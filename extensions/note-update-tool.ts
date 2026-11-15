// Tool for the model: store the note text in the session.
// The model authors the text; this file only puts it into the session.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { NOTE_TYPE } from "./previous-note.ts";

export function registerNoteUpdateTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "note_update",
    label: "Update note",
    description: "Store the full note text. Always send the whole note, never a patch or a diff.",
    promptSnippet: "Rewrite the whole note and store it with note_update.",
    parameters: Type.Object({
      text: Type.String({ description: "The whole note text." }),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, _ctx) {
      // Stored as a session entry: saved right away, visible in the session file,
      // never part of the model context.
      pi.appendEntry(NOTE_TYPE, { text: params.text });
      return {
        content: [{ type: "text", text: `Note stored (${params.text.length} characters).` }],
        details: { characters: params.text.length },
      };
    },
  });
}
