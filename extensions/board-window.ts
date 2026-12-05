// Update window: from the board request until the agent explicitly finishes it.
// While open, every tool except the board tools is blocked.
// Tools stay registered (keeps the prompt cache), calls are cut at execution.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { Board } from "./board.ts";
import { BOARD_TYPE } from "./board-storage.ts";
import type { BoardStructureChanges } from "./board-update.ts";

const openWindows = new Map<string, { board: Board; branchEntryId: string | null; changesByEntry: Map<string, BoardStructureChanges> }>();
const finishedEntries = new Map<string, string>();
const PAYLOAD_FIELDS = ["intention", "why", "completionCondition", "finding", "status",
  "evidence", "action", "result"] as const;

function sessionIdOf(ctx: ExtensionContext): string {
  return ctx.sessionManager.getSessionId();
}

// Open the window when the update request is sent.
// Shared by board update thresholds and both compaction paths.
export function openBoardWindow(ctx: ExtensionContext, board: Board): void {
  const sessionId = sessionIdOf(ctx);
  if (openWindows.has(sessionId)) return;
  finishedEntries.delete(sessionId);
  openWindows.set(sessionId, {
    board: structuredClone(board),
    branchEntryId: ctx.sessionManager.getBranch().at(-1)?.id ?? null,
    changesByEntry: new Map(),
  });
}

// Cancel pending state on errors, or consume it after compaction.
export function closeBoardWindow(ctx: ExtensionContext): void {
  const sessionId = sessionIdOf(ctx);
  openWindows.delete(sessionId);
  finishedEntries.delete(sessionId);
}

export function getFinishedBoardEntryId(ctx: ExtensionContext): string | null {
  return finishedEntries.get(sessionIdOf(ctx)) ?? null;
}

export function recordBoardStructureChanges(ctx: ExtensionContext, changes: BoardStructureChanges): void {
  const window = openWindows.get(sessionIdOf(ctx));
  if (!window || (!changes.createdIds.length && !changes.renames.size)) return;
  const entry = ctx.sessionManager.getBranch().at(-1);
  if (!entry || entry.type !== "custom" || entry.customType !== BOARD_TYPE) {
    throw new Error("Cannot track card names: the saved board entry is missing");
  }
  window.changesByEntry.set(entry.id, changes);
}

// Finishing acknowledges a particular saved snapshot, not merely a tool call.
export function finishBoardWindow(
  ctx: ExtensionContext, board: Board, entryId: string | null,
): { ok: true } | { ok: false; error: string } {
  const sessionId = sessionIdOf(ctx);
  const initial = openWindows.get(sessionId);
  if (!initial) return { ok: false, error: "board_finish: no board update window is open" };
  const branch = ctx.sessionManager.getBranch();
  if (initial.branchEntryId !== null
    && !branch.some((entry) => entry.id === initial.branchEntryId)) {
    return { ok: false, error: "board_finish: update request is no longer on the current branch" };
  }
  if (entryId === null) return { ok: false, error: "board_finish: no updated board has been stored" };
  const originalIds = new Map(Object.keys(initial.board.cards).map((id) => [id, id]));
  for (const entry of branch) {
    const changes = initial.changesByEntry.get(entry.id);
    if (!changes) continue;
    for (const id of changes.createdIds) originalIds.delete(id);
    for (const [id, name] of changes.renames) {
      const originalId = originalIds.get(id);
      originalIds.delete(id);
      if (originalId !== undefined) originalIds.set(name, originalId);
    }
  }
  const changed = Object.keys(board.cards).some((id) => {
    const originalId = originalIds.get(id);
    const before = originalId === undefined ? undefined : initial.board.cards[originalId];
    const after = board.cards[id] as unknown as Record<string, unknown>;
    return PAYLOAD_FIELDS.some((field) => {
      const current = after[field];
      const previous = before?.[field];
      return typeof current === "string" && current.trim() !== ""
        && current.trim() !== (typeof previous === "string" ? previous.trim() : "");
    });
  });
  if (!changed) {
    return { ok: false, error: "board_finish: no payload change since the window opened; change intention, why, completionCondition, finding, status, evidence, action, or result. Clearing fields or changing only sources or links does not count" };
  }
  openWindows.delete(sessionId);
  finishedEntries.set(sessionId, entryId);
  return { ok: true };
}

// True while the agent must update the board first.
export function isBoardWindowOpen(ctx: ExtensionContext): boolean {
  return openWindows.has(sessionIdOf(ctx));
}

export function registerToolGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (!isBoardWindowOpen(ctx)) return;
    if (event.toolName === "board_read" || event.toolName === "board_update"
      || event.toolName === "board_finish") return;
    return {
      block: true,
      reason: "Board update is not finished: save payload changes with board_update, then call board_finish before continuing.",
    };
  });
}
