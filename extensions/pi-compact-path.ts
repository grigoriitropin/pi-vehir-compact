// Pi-triggered compaction: cancel the original operation and request a board update.
// A fresh board acknowledged by board_finish permits compaction at turn_end.

import type { ExtensionAPI, ExtensionContext, TurnEndEvent, TurnEndEventResult } from "@earendil-works/pi-coding-agent";
import { BOARD_TYPE } from "./board-storage.ts";
import { validateBoard } from "./board-validation.ts";
import { requestBoardUpdate } from "./board-update-request.ts";
import { closeBoardWindow, getFinishedBoardEntryId } from "./board-window.ts";
import { compactionSummary } from "./compact.ts";

// Entry preceding the request; finish must acknowledge a newer board snapshot.
const pendingBoardUpdate = new Map<string, string | null>();
// Requests armed by our cancellation hook, delivered only after pi finishes it.
const requestsAfterCancellation = new Set<string>();

export function resetPiCompactPath(ctx: ExtensionContext): void {
  const sessionId = ctx.sessionManager.getSessionId();
  pendingBoardUpdate.delete(sessionId);
  requestsAfterCancellation.delete(sessionId);
}

// Reporting must not throw out of the cancellation hook: pi catches hook
// exceptions and could otherwise fall through to its default summarizer.
function notifyError(ctx: ExtensionContext, message: string): void {
  try {
    ctx.ui.notify(message, "error");
  } catch (error) {
    console.error(message, "Failed to notify UI:", error);
  }
}

export function piCompactTurnEnd(
  event: TurnEndEvent,
  ctx: ExtensionContext,
): TurnEndEventResult | void {
  const sessionId = ctx.sessionManager.getSessionId();
  if (!pendingBoardUpdate.has(sessionId)) return;

  if (event.outcome !== "completed" || event.message.stopReason === "length") {
    pendingBoardUpdate.delete(sessionId);
    requestsAfterCancellation.delete(sessionId);
    closeBoardWindow(ctx);
    const reason = event.message.stopReason === "length" ? "response truncated (length)" : `turn ${event.outcome}`;
    notifyError(ctx, `pi compact cancelled: ${reason}`);
    return;
  }

  const branch = ctx.sessionManager.getBranch();
  const afterId = pendingBoardUpdate.get(sessionId);
  const afterIndex = afterId === null ? -1 : branch.findIndex((entry) => entry.id === afterId);
  if (afterId !== null && afterIndex === -1) {
    pendingBoardUpdate.delete(sessionId);
    closeBoardWindow(ctx);
    notifyError(ctx, "pi compact cancelled: board request is no longer on the current branch");
    return;
  }

  for (let i = branch.length - 1; i > afterIndex; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== BOARD_TYPE) continue;
    const validation = validateBoard(entry.data);
    if (!validation.ok) {
      pendingBoardUpdate.delete(sessionId);
      closeBoardWindow(ctx);
      notifyError(ctx, `pi compact cancelled: invalid fresh board entry ${entry.id}: ${validation.error}`);
      return;
    }

    const finishedEntryId = getFinishedBoardEntryId(ctx);
    if (finishedEntryId === null) return;
    if (finishedEntryId !== entry.id) {
      pendingBoardUpdate.delete(sessionId);
      closeBoardWindow(ctx);
      notifyError(ctx, "pi compact cancelled: board changed after board_finish");
      return;
    }
    const summary = compactionSummary();
    pendingBoardUpdate.delete(sessionId);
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

export function registerPiCompactHook(pi: ExtensionAPI): void {
  pi.on("session_before_compact", (_event, ctx) => {
    // Always cancel, including repeated calls and failures. Never delegate
    // summary generation to pi; turn_end supplies the actual compaction.
    try {
      const sessionId = ctx.sessionManager.getSessionId();
      if (!pendingBoardUpdate.has(sessionId)) {
        const branch = ctx.sessionManager.getBranch();
        pendingBoardUpdate.set(sessionId, branch.at(-1)?.id ?? null);
        requestsAfterCancellation.add(sessionId);
      }
    } catch (error) {
      notifyError(ctx, `pi compact board request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { cancel: true };
  });

  pi.on("session_compact_failed", (event, ctx) => {
    const sessionId = ctx.sessionManager.getSessionId();
    if (!requestsAfterCancellation.delete(sessionId)) return;
    if (!event.aborted || event.errorMessage) {
      pendingBoardUpdate.delete(sessionId);
      closeBoardWindow(ctx);
      notifyError(ctx, `pi compact failed: ${event.errorMessage ?? "expected cancellation did not occur"}`);
      return;
    }
    // Manual compaction has cleared its busy state before this event.
    // sendMessage can now start the updater outside session_before_compact.
    try {
      const request = requestBoardUpdate(pi, ctx);
      if (!request.ok) {
        // The request function has already reported the exact failure to the UI.
        pendingBoardUpdate.delete(sessionId);
        closeBoardWindow(ctx);
      }
    } catch (error) {
      pendingBoardUpdate.delete(sessionId);
      closeBoardWindow(ctx);
      notifyError(ctx, `pi compact board request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
