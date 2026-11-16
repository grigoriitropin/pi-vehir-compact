// Two-phase compaction: cancel plus the same note request as 30/60,
// then return the fresh note with no tail.
// First hook call cancels and asks the agent to update the note.
// The agent updates it in a normal turn, so the prefix stays intact.
// Second hook call (after re-compact) returns the fresh text.

// The updater request text already carries the previous note,
// so the agent never needs to read it separately here.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { previousNote } from "./previous-note.ts";
import { requestNoteUpdate } from "./note-request.ts";

// Tag for the note inside our compaction summary.
// Pi wraps the whole summary in its own <summary> block.
export const NOTE_TAG = "vehir-note";

// Wrap the note text so the next loop sees context plus the tagged note.
export function wrapNoteForCompaction(text: string): string {
  return `Your memory was wiped.\nYou cannot recall the past; only reconstruct it from freshly verified facts.\nLive in the present; touch the past only when the present demands it.\n\n## Memory trust ranking\n**Lower number means higher trust. Anything below 1 can be outdated, inaccurate, mistaken, or fabricated.**\n1. Live verified observations classifiable as facts\n2. System prompt, tool list, and AGENTS.md\n3. Your own notes from past loops\n4. Everything else written or fetched, treated as unverified\n<${NOTE_TAG}>\n${text}\n</${NOTE_TAG}>`;
}

// Sessions waiting for the updater to finish.
// Key is the session id, value is the note text seen at request time.
// A changed text later means the updater wrote a fresh note.
const pendingNoteUpdate = new Map<string, string | null>();

// Sessions for which the follow-up compact was already triggered.
// Prevents pressing compact twice while waiting for the second hook.
const recompactSent = new Set<string>();

// Called from turn_end: true when the updater produced a fresh note
// and the follow-up compact was not requested yet.
// Marks the session so only one follow-up compact is sent.
export function shouldRecompactAfterNoteUpdate(ctx: ExtensionContext): boolean {
  const sessionId = ctx.sessionManager.getSessionId();
  if (!pendingNoteUpdate.has(sessionId)) return false;
  if (recompactSent.has(sessionId)) return false;
  const oldText = pendingNoteUpdate.get(sessionId) ?? null;
  const current = previousNote(ctx);
  if (!current) return false;
  if (current === oldText) return false;
  recompactSent.add(sessionId);
  return true;
}

export function registerCompactHook(pi: ExtensionAPI): void {
  pi.on("session_before_compact", async (event, ctx) => {
    const sessionId = ctx.sessionManager.getSessionId();

    // Second call: the updater already ran, return its fresh text.
    if (pendingNoteUpdate.has(sessionId)) {
      pendingNoteUpdate.delete(sessionId);
      recompactSent.delete(sessionId);
      const text = previousNote(ctx);
      // No fresh note even after the update: fail open once,
      // let pi decide instead of looping forever.
      if (!text) return;
      try {
        ctx.ui.notify("vehir compact hook: return note", "info");
      } catch {
        // No UI (headless/RPC): stay silent.
      }
      return {
        compaction: {
          summary: wrapNoteForCompaction(text),
          // Null drops everything pi divided: no tail kept.
          firstKeptEntryId: null as unknown as string,
          tokensBefore: event.preparation.tokensBefore,
        },
      };
    }

    // First call: remember the current text, send the same request
    // as the 30/60 trigger, and cancel this compaction.
    // The follow-up compact happens from turn_end after the note lands.
    pendingNoteUpdate.set(sessionId, previousNote(ctx));
    requestNoteUpdate(pi, ctx);
    try {
      ctx.ui.notify("vehir compact hook: request note", "info");
    } catch {
      // No UI (headless/RPC): stay silent.
    }
    return { cancel: true };
  });
}
