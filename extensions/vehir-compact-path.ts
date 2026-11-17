// Vehir-triggered compaction: request the usual board update, then replace
// context at turn_end without aborting the run or calling a summarizer.

import type { ExtensionAPI, ExtensionContext, TurnEndEvent, TurnEndEventResult } from "@earendil-works/pi-coding-agent";
import { compactionSummary } from "./compact.ts";
import { requestBoardUpdate } from "./board-update-request.ts";
import { closeBoardWindow, getFinishedBoardEntryId } from "./board-window.ts";
import { BOARD_TYPE } from "./board-storage.ts";
import { validateBoard } from "./board-validation.ts";
import { shouldCompactNow } from "./trigger.ts";

// The entry preceding our request, not the previous board's content.
// A newer saved snapshot must also be acknowledged by board_finish.
const pending = new Map<string, string | null>();

export function resetVehirCompactPath(ctx: ExtensionContext): void {
  pending.delete(ctx.sessionManager.getSessionId());
}

export function vehirCompactTurnEnd(
  pi: ExtensionAPI,
  event: TurnEndEvent,
  ctx: ExtensionContext,
): TurnEndEventResult | void {
  const sessionId = ctx.sessionManager.getSessionId();
  const branch = ctx.sessionManager.getBranch();

  if (event.outcome !== "completed" || event.message.stopReason === "length") {
    if (pending.delete(sessionId)) {
      closeBoardWindow(ctx);
      const reason = event.message.stopReason === "length" ? "response truncated (length)" : `turn ${event.outcome}`;
      ctx.ui.notify(`vehir compact cancelled: ${reason}`, "error");
    }
    return;
  }

  if (!pending.has(sessionId)) {
    const trigger = shouldCompactNow(ctx);
    if (!trigger) return;
    pending.set(sessionId, branch.at(-1)?.id ?? null);
    const request = requestBoardUpdate(pi, ctx);
    if (!request.ok) {
      // The request function has already reported the exact failure to the UI.
      pending.delete(sessionId);
      closeBoardWindow(ctx);
    }
    return;
  }

  const afterId = pending.get(sessionId);
  const afterIndex = afterId === null ? -1 : branch.findIndex((entry) => entry.id === afterId);
  if (afterId !== null && afterIndex === -1) {
    pending.delete(sessionId);
    closeBoardWindow(ctx);
    ctx.ui.notify("vehir compact cancelled: board request is no longer on the current branch", "error");
    return;
  }

  for (let i = branch.length - 1; i > afterIndex; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== BOARD_TYPE) continue;
    const validation = validateBoard(entry.data);
    if (!validation.ok) {
      pending.delete(sessionId);
      closeBoardWindow(ctx);
      ctx.ui.notify(`vehir compact cancelled: invalid fresh board entry ${entry.id}: ${validation.error}`, "error");
      return;
    }

    const finishedEntryId = getFinishedBoardEntryId(ctx);
    if (finishedEntryId === null) return;
    if (finishedEntryId !== entry.id) {
      pending.delete(sessionId);
      closeBoardWindow(ctx);
      ctx.ui.notify("vehir compact cancelled: board changed after board_finish", "error");
      return;
    }
    const summary = compactionSummary();
    pending.delete(sessionId);
    closeBoardWindow(ctx);
    return {
      entries: [
        ...event.entries,
        { type: "compaction", summary, firstKeptEntryId: null },
      ],
      continue: true,
    };
  }
}
