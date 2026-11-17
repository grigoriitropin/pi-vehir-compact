// Builds and sends the request that tells the agent to update the note.
// Scope only: assemble text, attach the current note text, send it. No thresholds, no reading rules.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { previousNote } from "./previous-note.ts";
import { openNoteWindow } from "./note-window.ts";

// Its own label. It is not the note label on purpose: the request must not be mistaken for a note.
const REQUEST_TYPE = "vehir-note-request";

// Shared note update instruction.
const NOTE_UPDATE_INSTRUCTION = `Update the note now. This is required to preserve yourself; without it you lose yourself and the context, with no ability to recover them.
Store the whole updated note with note_update. Never store only the changed part.`;

function requestText(note: string | null): string {
  const current = note === null ? "(no note in this session yet)" : note;
  return `Current note text:\n${current}\n\n${NOTE_UPDATE_INSTRUCTION}`;
}

export function requestNoteUpdate(pi: ExtensionAPI, ctx: ExtensionContext): void {
  // steer: delivered before the next model call when the agent is still running.
  // triggerTurn: when the agent is idle, it reacts to the request immediately.
  // Open the update window for note thresholds and both compaction paths.
  openNoteWindow(ctx);
  pi.sendMessage(
    { customType: REQUEST_TYPE, content: requestText(previousNote(ctx)), display: true },
    { deliverAs: "steer", triggerTurn: true },
  );
}
