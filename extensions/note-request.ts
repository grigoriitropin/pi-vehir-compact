// Builds and sends the request that tells the agent to update the note.
// Scope only: assemble text, attach the current note text, send it. No thresholds, no reading rules.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { previousNote } from "./previous-note.ts";
import { openNoteWindow } from "./note-window.ts";

// Its own label. It is not the note label on purpose: the request must not be mistaken for a note.
const REQUEST_TYPE = "vehir-note-request";

// Base truth only. Structure grows later.
const TEST_INSTRUCTION = `Time to update the note.
Store the whole updated note with note_update. Never store only the changed part.`;

function requestText(note: string | null): string {
  const current = note === null ? "(no note in this session yet)" : note;
  return `Current note text:\n${current}\n\n${TEST_INSTRUCTION}`;
}

export function requestNoteUpdate(pi: ExtensionAPI, ctx: ExtensionContext): void {
  // steer: delivered before the next model call when the agent is still running.
  // triggerTurn: when the agent is idle, it reacts to the request immediately.
  // Opening the window here covers both paths: 30/60 triggers and compact hook.
  openNoteWindow(ctx);
  pi.sendMessage(
    { customType: REQUEST_TYPE, content: requestText(previousNote(ctx)), display: true },
    { deliverAs: "steer", triggerTurn: true },
  );
}
