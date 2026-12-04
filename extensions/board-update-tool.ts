// Model-facing board transaction tool. Storage receives one validated snapshot;
// failures leave the update window open so the agent can correct its batch.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BOARD_CARD_IDS, type CardId } from "./board.ts";
import { readBoard, writeBoard } from "./board-storage.ts";
import { applyBoardChanges } from "./board-update.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters } from "./board-validation.ts";

const cardId = Type.String({ enum: [...BOARD_CARD_IDS] });
const strict = { additionalProperties: false };
const patch = Type.Object({
  field: Type.String({ enum: ["intention", "why", "completionCondition", "finding", "status",
    "evidence", "action", "result", "sources"] }),
  oldText: Type.String({ description: "Exact text occurring once in this field. Empty only when the field is empty; an unselected B status is empty." }),
  newText: Type.String({ description: "Replacement text." }),
}, strict);
const link = Type.Object({
  operation: Type.String({ enum: ["add_link", "patch_link", "remove_link", "relink"] }),
  targetId: cardId,
  description: Type.Optional(Type.String({ minLength: 1, description: "Required for add_link." })),
  oldText: Type.Optional(Type.String({ minLength: 1, description: "Required for patch_link: exact text in the link description." })),
  newText: Type.Optional(Type.String({ description: "Required for patch_link: replacement text." })),
}, strict);
const parameters = Type.Object({
  changes: Type.Array(Type.Object({
    cardId,
    patches: Type.Optional(Type.Array(patch, { minItems: 1, description: "Field diffs, applied in order before this group's link operations." })),
    links: Type.Optional(Type.Array(link, { minItems: 1, description: "Optional changes to additional relationships, applied in order." })),
  }, strict), { minItems: 1, description: `One atomic batch of card groups, executed in order. Each group contains cardId and patches, links, or both. Only the final board state is validated.

All 30 card slots already exist. A card's category is fixed by its address:

A — Goals and intentions
Required fields: intention, why, completionCondition, sources.

B — Findings and assumptions
Required fields: finding, status, evidence, sources.
status must be fact or assumption.

C — Actions and results
Required fields: action, result, sources.

Each card may remain empty. Once filled, it must have non-empty values for every required field of its category.
Additional outgoing links require their source card to be filled; their target cards may remain empty.
Fixed parent links exist independently of card content.

To fill or empty a card, include all necessary field and link changes in the same batch.
Payload limit: ${CARD_CHARACTER_ALLOWANCE} characters per card across all authored fields.
Card text and link descriptions are single-line mermaid-safe text: no double quotes or control characters.` }),
}, strict);

type BoardUpdateDetails = {
  stored: boolean;
  error?: string;
  cards?: { id: CardId; characters: number; allowance: number; overflow: boolean }[];
};

function failure(ctx: ExtensionContext, message: string, stored: boolean) {
  let error = message;
  try {
    ctx.ui.notify(error, "error");
  } catch (notifyError) {
    error += `; UI notification failed: ${notifyError instanceof Error ? notifyError.message : String(notifyError)}`;
    console.error(error);
  }
  return {
    isError: true,
    content: [{ type: "text" as const, text: error }],
    details: { stored, error },
  };
}

export function registerBoardUpdateTool(pi: ExtensionAPI): void {
  pi.registerTool<typeof parameters, BoardUpdateDetails>({
    name: "board_update",
    label: "Update board",
    description: "Update board cards and additional relationships in one atomic batch of exact field diffs, link operations, and relinks. Select relationships by targetId; each card can link to a target only once. Parent relationships are automatic and fixed: do not add, edit, remove, or relink them. Clear fields with exact diffs. Dates and hashes are automatic. A failed batch is not partially applied.",
    promptSnippet: "Update individual cards with board_update. Group changes by cardId. Use patches for exact field diffs and optional links for relationship operations; submit all required fields together for an empty card. Parent links already exist and cannot be changed. Select additional links by targetId. Relink explicitly to acknowledge changed references. During an update window, call board_finish when all changes are saved.",
    parameters,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      let stored = false;
      try {
        if (signal?.aborted) return failure(ctx, "board_update cancelled before storage", stored);
        // The provider schema rejects unknown top-level fields; retain that rule
        // when execute is called directly as well.
        if (params === null || typeof params !== "object" || Array.isArray(params)
          || !Object.hasOwn(params, "changes") || Object.keys(params).some((key) => key !== "changes")) {
          return failure(ctx, "board_update: expected an object containing only changes", stored);
        }
        const current = readBoard(ctx);
        if (!current.ok) return failure(ctx, current.error, stored);
        const result = applyBoardChanges(current.board, params.changes);
        if (!result.ok) return failure(ctx, result.error, stored);
        const cards = result.changedCardIds.map((id) => {
          const characters = countCardCharacters(result.board.cards[id]);
          return { id, characters, allowance: CARD_CHARACTER_ALLOWANCE,
            overflow: characters > CARD_CHARACTER_ALLOWANCE };
        });
        if (signal?.aborted) return failure(ctx, "board_update cancelled before storage", stored);
        const saved = writeBoard(pi, result.board);
        if (!saved.ok) return failure(ctx, saved.error, stored);
        stored = true;
        const lines = cards.map((card) => `${card.id}: ${card.characters} / ${card.allowance}`
          + (card.overflow ? " — OVERFLOW: compress this card" : ""));
        return {
          content: [{ type: "text" as const, text: `Board stored.\n${lines.join("\n")}` }],
          details: { stored, cards },
        };
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        return failure(ctx, stored ? `Board stored, but completion failed: ${reason}`
          : `board_update failed: ${reason}`, stored);
      }
    },
  });
}
