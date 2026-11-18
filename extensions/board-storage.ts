// Store complete boards as session entries. Read only the current branch;
// note entries and rendered board text are not board storage.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { createEmptyBoard, type Board } from "./board.ts";
import { validateBoard } from "./board-validation.ts";

export const BOARD_TYPE = "vehir-board";

export type BoardReadResult =
  | { ok: true; board: Board; entryId: string | null }
  | { ok: false; error: string };

export type BoardWriteResult =
  | { ok: true }
  | { ok: false; error: string };

export function readBoard(ctx: Pick<ExtensionContext, "sessionManager">): BoardReadResult {
  try {
    const branch = ctx.sessionManager.getBranch();
    for (let i = branch.length - 1; i >= 0; i--) {
      const entry = branch[i];
      if (entry.type !== "custom" || entry.customType !== BOARD_TYPE) continue;
      const result = validateBoard(entry.data, { existing: true });
      if (!result.ok) {
        // A broken latest board is an error, not permission to resurrect an old one.
        return { ok: false, error: `${BOARD_TYPE} entry ${entry.id}: ${result.error}` };
      }
      return { ok: true, board: structuredClone(result.board), entryId: entry.id };
    }
    // No board has been stored on this branch. Do not append an empty entry.
    return { ok: true, board: createEmptyBoard(), entryId: null };
  } catch (error) {
    return { ok: false, error: `Failed to read ${BOARD_TYPE}: ${error instanceof Error ? error.message : String(error)}` };
  }
}

export function writeBoard(pi: Pick<ExtensionAPI, "appendEntry">, board: unknown): BoardWriteResult {
  try {
    const result = validateBoard(board);
    if (!result.ok) return { ok: false, error: `Cannot store ${BOARD_TYPE}: ${result.error}` };
    // Detach the saved snapshot so later caller edits cannot mutate entry data.
    pi.appendEntry(BOARD_TYPE, structuredClone(result.board));
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `Failed to store ${BOARD_TYPE}: ${error instanceof Error ? error.message : String(error)}` };
  }
}
