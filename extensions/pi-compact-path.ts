// Pi-triggered compaction: cancel the original operation and request a note.
// The fresh note becomes a compaction entry at turn_end, without re-compacting.

import type { ExtensionAPI, ExtensionContext, TurnEndEvent, TurnEndEventResult } from "@earendil-works/pi-coding-agent";
import { NOTE_TYPE } from "./previous-note.ts";
import { requestNoteUpdate } from "./note-request.ts";
import { closeNoteWindow } from "./note-window.ts";
import { wrapNoteForCompaction } from "./compact.ts";

// Entry preceding the request. A new entry with identical text is fresh too.
const pendingNoteUpdate = new Map<string, string | null>();
// Requests armed by our cancellation hook, delivered only after pi finishes it.
const requestsAfterCancellation = new Set<string>();

export function resetPiCompactPath(ctx: ExtensionContext): void {
  const sessionId = ctx.sessionManager.getSessionId();
  pendingNoteUpdate.delete(sessionId);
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
  if (!pendingNoteUpdate.has(sessionId)) return;

  if (event.outcome !== "completed" || event.message.stopReason === "length") {
    pendingNoteUpdate.delete(sessionId);
    requestsAfterCancellation.delete(sessionId);
    closeNoteWindow(ctx);
    const reason = event.message.stopReason === "length" ? "response truncated (length)" : `turn ${event.outcome}`;
    notifyError(ctx, `pi compact cancelled: ${reason}`);
    return;
  }

  const branch = ctx.sessionManager.getBranch();
  const afterId = pendingNoteUpdate.get(sessionId);
  const afterIndex = afterId === null ? -1 : branch.findIndex((entry) => entry.id === afterId);
  if (afterId !== null && afterIndex === -1) {
    pendingNoteUpdate.delete(sessionId);
    closeNoteWindow(ctx);
    notifyError(ctx, "pi compact cancelled: note request is no longer on the current branch");
    return;
  }

  for (let i = branch.length - 1; i > afterIndex; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== NOTE_TYPE) continue;
    const text = (entry.data as { text?: unknown } | undefined)?.text;
    if (typeof text !== "string" || !text.trim()) {
      pendingNoteUpdate.delete(sessionId);
      closeNoteWindow(ctx);
      notifyError(ctx, "pi compact cancelled: fresh note text is missing or empty");
      return;
    }

    const summary = wrapNoteForCompaction(text.trim());
    pendingNoteUpdate.delete(sessionId);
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
      if (!pendingNoteUpdate.has(sessionId)) {
        const branch = ctx.sessionManager.getBranch();
        pendingNoteUpdate.set(sessionId, branch.at(-1)?.id ?? null);
        requestsAfterCancellation.add(sessionId);
      }
    } catch (error) {
      notifyError(ctx, `pi compact note request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return { cancel: true };
  });

  pi.on("session_compact_failed", (event, ctx) => {
    const sessionId = ctx.sessionManager.getSessionId();
    if (!requestsAfterCancellation.delete(sessionId)) return;
    if (!event.aborted || event.errorMessage) {
      pendingNoteUpdate.delete(sessionId);
      notifyError(ctx, `pi compact failed: ${event.errorMessage ?? "expected cancellation did not occur"}`);
      return;
    }
    // Manual compaction has cleared its busy state before this event.
    // sendMessage can now start the updater outside session_before_compact.
    try {
      requestNoteUpdate(pi, ctx);
    } catch (error) {
      pendingNoteUpdate.delete(sessionId);
      closeNoteWindow(ctx);
      notifyError(ctx, `pi compact note request failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  });
}
