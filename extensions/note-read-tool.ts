// Tool for the model: read the current note text out of the session.
// Reading only. Writing lives in note-update-tool.ts.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { previousNote } from "./previous-note.ts";

export function registerNoteReadTool(pi: ExtensionAPI): void {
  pi.registerTool({
    name: "note_read",
    label: "Read note",
    description: "Return the current note text. If the session has no note yet, it says so.",
    promptSnippet: "Read the current note with note_read before updating it.",
    parameters: Type.Object({}),
    async execute(_toolCallId, _params, _signal, _onUpdate, ctx) {
      const note = previousNote(ctx);
      if (note === null) {
        return {
          content: [{ type: "text", text: "There is no note in this session yet." }],
          details: { hasNote: false },
        };
      }
      return {
        content: [{ type: "text", text: note }],
        details: { hasNote: true, characters: note.length },
      };
    },
  });
}
