// Vehir-triggered compaction: request the usual note update, then replace
// context at turn_end without aborting the run or calling a summarizer.

import type { ExtensionAPI, ExtensionContext, TurnEndEvent, TurnEndEventResult } from "@earendil-works/pi-coding-agent";
import { wrapNoteForCompaction } from "./compact.ts";
import { requestNoteUpdate } from "./note-request.ts";
import { closeNoteWindow } from "./note-window.ts";
import { NOTE_TYPE } from "./previous-note.ts";
import { shouldCompactNow } from "./trigger.ts";

// The entry preceding our request, not the previous note's text.
// Saving identical text again still counts as a fresh note.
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
      closeNoteWindow(ctx);
      const reason = event.message.stopReason === "length" ? "response truncated (length)" : `turn ${event.outcome}`;
      ctx.ui.notify(`vehir compact cancelled: ${reason}`, "error");
    }
    return;
  }

  if (!pending.has(sessionId)) {
    const trigger = shouldCompactNow(ctx);
    if (!trigger) return;
    pending.set(sessionId, branch.at(-1)?.id ?? null);
    requestNoteUpdate(pi, ctx);
    return;
  }

  const afterId = pending.get(sessionId);
  const afterIndex = afterId === null ? -1 : branch.findIndex((entry) => entry.id === afterId);
  if (afterId !== null && afterIndex === -1) {
    pending.delete(sessionId);
    closeNoteWindow(ctx);
    ctx.ui.notify("vehir compact cancelled: note request is no longer on the current branch", "error");
    return;
  }

  for (let i = branch.length - 1; i > afterIndex; i--) {
    const entry = branch[i];
    if (entry.type !== "custom" || entry.customType !== NOTE_TYPE) continue;
    const text = (entry.data as { text?: unknown } | undefined)?.text;
    if (typeof text !== "string" || !text.trim()) {
      pending.delete(sessionId);
      closeNoteWindow(ctx);
      ctx.ui.notify("vehir compact cancelled: fresh note text is missing or empty", "error");
      return;
    }

    const summary = wrapNoteForCompaction(text.trim());
    pending.delete(sessionId);
    return {
      entries: [
        ...event.entries,
        { type: "compaction", summary, firstKeptEntryId: null },
      ],
      continue: true,
    };
  }
}
