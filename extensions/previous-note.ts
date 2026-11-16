// Finds the note the agent last had in this session and hands its text out.
// Scope: reading only. Writing a note, delivering it, and prompts live elsewhere.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

// Label of the entries our agent writes when it authors a note.
export const NOTE_TYPE = "vehir-note";

// Shape of the data we store in a note entry. The text field may be missing.
type NoteData = { text?: string };

// Tag written by wrapNoteForCompaction in compact.ts.
// Strips our wrapper so wrapping does not nest on every loop.
// Returns the input unchanged when the tag is absent (old notes).
export function unwrapNote(text: string): string {
  const m = text.match(/<vehir-note>([\s\S]*)<\/vehir-note>/);
  return m ? m[1].trim() : text;
}

// Walks the current branch backwards, so the newest thing found first wins.
// Returns null when the session has no note yet.
export function previousNote(ctx: ExtensionContext): string | null {
  const branch = ctx.sessionManager.getBranch();
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];

    if (entry.type === "compaction") {
      const summary = unwrapNote(entry.summary.trim());
      if (summary) return summary;
      continue;
    }

    if (entry.type === "custom" && entry.customType === NOTE_TYPE) {
      const data = entry.data as NoteData | undefined;
      const text = data?.text?.trim();
      if (text) return text;
    }
  }
  return null;
}
