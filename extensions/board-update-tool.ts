// Model-facing board transaction tool. Storage receives one validated snapshot;
// failures leave the update window open so the agent can correct its batch.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { ANCHORS, CARD_TEXT_ALLOWANCE, LINK_BUDGET, type Board } from "./board.ts";
import { readBoard, writeBoard } from "./board-storage.ts";
import { applyBoardChanges } from "./board-update.ts";
import { countCardCharacters, countLinkCharacters } from "./board-validation.ts";
import { recordBoardStructureChanges } from "./board-window.ts";

const cardId = Type.String({ description: "Card name: unique, ASCII letters, digits, underscore." });
const strict = { additionalProperties: false };
const patch = Type.Object({
  field: Type.String({ enum: ["id", "intention", "why", "completionCondition", "finding", "status",
    "evidence", "action", "result", "sources"] }),
  oldText: Type.String({ description: "Exact text occurring once in this field. For id, use the full current name. Empty only when the field is empty; an unselected status is empty." }),
  newText: Type.String({ description: "Replacement text." }),
}, strict);
const link = Type.Object({
  operation: Type.String({ enum: ["add_link", "patch_link", "remove_link", "relink"] }),
  targetId: cardId,
  description: Type.Optional(Type.String({ minLength: 1, description: "Required for add_link: the reason for this relationship." })),
  oldText: Type.Optional(Type.String({ minLength: 1, description: "Required for patch_link: exact text in the link description." })),
  newText: Type.Optional(Type.String({ description: "Required for patch_link: replacement text." })),
}, strict);
const parameters = Type.Object({
  changes: Type.Array(Type.Object({
    cardId,
    parent: Type.Optional(Type.String({ description: "Anchor or parent card name, required when creating a card." })),
    patches: Type.Optional(Type.Array(patch, { minItems: 1, description: "Field diffs, applied in order before this group's link operations." })),
    links: Type.Optional(Type.Array(link, { minItems: 1, description: "Optional changes to additional relationships, applied in order." })),
  }, strict), { minItems: 1, description: `One atomic batch of card groups, executed in order. Each group contains cardId and patches, links, or both. Only the final board state is validated.

The board root is VehirBoard. Three fixed anchors hang on it:

${ANCHORS.map((anchor) => `- ${anchor}`).join("\n")}

Each anchor has room for one child. Every other card has exactly one parent and at most four children. At most ten cards per anchor category (the whole subtree under the anchor's child, including that child).

Card fields:
intention, why, completionCondition, sources.
finding, status, evidence, sources.
action, result, sources.
status must be fact or assumption.

Each card may remain empty. Once filled, it must have non-empty values for every field you use.
Additional outgoing links require their source card to be filled; their target cards may remain empty. Every link needs a non-empty reason (description).
Fixed parent relationships exist independently of card content: do not add, edit, remove, or relink them.

To create a card, supply its new cardId, parent, and field diffs. The parent stays fixed after creation.
To empty a card, clear its fields and remove its additional outgoing links in the same batch.
To rename a card, patch its full id. Include changes to every card that still references it. Use the original names throughout this batch; remaining references follow the rename when the batch is saved.

Payload limits: ${CARD_TEXT_ALLOWANCE} characters per card for text fields; ${LINK_BUDGET} characters per card summed across its outgoing link descriptions. These budgets are independent.
Card text and link descriptions are single-line mermaid-safe text: no double quotes or control characters.` }),
}, strict);

type BoardUpdateDetails = {
  stored: boolean;
  error?: string;
  cards?: { id: string; characters: number; allowance: number; linkCharacters: number; linkBudget: number; overflow: boolean; linkOverflow: boolean }[];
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
    description: "Update board cards and additional relationships in one atomic batch of exact field diffs, link operations, and relinks. Select relationships by targetId; each card can link to a target only once. Parent relationships are fixed by the parent field: do not add, edit, remove, or relink them. Create cards with cardId, parent, and field diffs. Empty a card by clearing its fields and removing its additional outgoing links. Rename by patching the full id and updating its referencing cards in the same batch. Dates and hashes are automatic. A failed batch is not partially applied.",
    promptSnippet: "Update individual cards with board_update. Group changes by cardId. Use patches for exact field diffs and optional links for relationship operations; submit all required fields together for an empty card. Parent links are fixed and cannot be changed. Select additional links by targetId. Relink explicitly to acknowledge changed references. During an update window, call board_finish when all changes are saved.",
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
          const card = result.board.cards[id] as Board["cards"][string];
          const characters = countCardCharacters(card);
          const linkCharacters = countLinkCharacters(card);
          return { id, characters, allowance: CARD_TEXT_ALLOWANCE,
            linkCharacters, linkBudget: LINK_BUDGET,
            overflow: characters > CARD_TEXT_ALLOWANCE,
            linkOverflow: linkCharacters > LINK_BUDGET };
        });
        if (signal?.aborted) return failure(ctx, "board_update cancelled before storage", stored);
        const saved = writeBoard(pi, result.board);
        if (!saved.ok) return failure(ctx, saved.error, stored);
        stored = true;
        recordBoardStructureChanges(ctx, result.structure);
        const lines = cards.map((card) => `${card.id}: ${card.characters}/${card.allowance}`
          + (card.overflow ? " — OVERFLOW: compress this card" : "")
          + `; links ${card.linkCharacters}/${card.linkBudget}`
          + (card.linkOverflow ? " — OVERFLOW: compress link descriptions" : ""));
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