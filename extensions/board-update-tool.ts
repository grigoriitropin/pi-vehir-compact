// Model-facing board transaction tool. Storage receives one validated snapshot;
// failures leave the update window open so the agent can correct its batch.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BOARD_CARD_IDS, type CardId } from "./board.ts";
import { readBoard, writeBoard } from "./board-storage.ts";
import { applyBoardChanges } from "./board-update.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters } from "./board-validation.ts";
import { closeBoardWindow } from "./board-window.ts";

const cardId = Type.Union(BOARD_CARD_IDS.map((id) => Type.Literal(id)));
const linkIndex = Type.Integer({ minimum: 0, description: "Zero-based index in this card's current Links block; earlier operations may shift indices." });
const strict = { additionalProperties: false };

function patchSchema(column: "A" | "B" | "C", fields: string[]) {
  return Type.Object({
    operation: Type.Literal("patch"),
    cardId: Type.Union(BOARD_CARD_IDS.filter((id) => id.startsWith(column)).map((id) => Type.Literal(id))),
    field: Type.Union(fields.map((field) => Type.Literal(field))),
    oldText: Type.String({ description: "Exact text occurring once in the specified field. Empty only when that field is empty; an unselected B status is empty." }),
    newText: Type.String({ description: "Replacement text. A populated B card's resulting status must be fact or assumption." }),
  }, strict);
}

const parameters = Type.Object({
  changes: Type.Array(Type.Union([
    patchSchema("A", ["intention", "why", "completionCondition", "sources"]),
    patchSchema("B", ["finding", "status", "evidence", "sources"]),
    patchSchema("C", ["action", "result", "sources"]),
    Type.Object({ operation: Type.Literal("clear"), cardId }, strict),
    Type.Object({
      operation: Type.Literal("add_link"), cardId, targetId: cardId,
      description: Type.String({ minLength: 1 }),
    }, strict),
    Type.Object({
      operation: Type.Literal("patch_link"), cardId, linkIndex,
      oldText: Type.String({ minLength: 1 }), newText: Type.String(),
    }, strict),
    Type.Object({ operation: Type.Literal("remove_link"), cardId, linkIndex }, strict),
    Type.Object({ operation: Type.Literal("relink"), cardId, linkIndex }, strict),
  ]), { minItems: 1, description: "One atomic batch, executed in order. Fill every required field of a new card in this batch. Final payload limit: 5000 characters per card; above 1000, compress the card." }),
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
    description: "Update board cards and relationships in one atomic batch of exact field diffs, clears, link operations, and relinks. Dates and hashes are automatic. A failed batch is not partially applied.",
    promptSnippet: "Update individual cards with board_update. Use exact field diffs; submit all required fields together for a new card. Relink explicitly to acknowledge changed references.",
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
        closeBoardWindow(ctx);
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
