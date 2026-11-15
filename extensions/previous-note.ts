// Finds the note the agent last had in this session and hands its text out.
// Scope: reading only. Writing a note, delivering it, and prompts live elsewhere.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

// Label of the entries our agent writes when it authors a note.
export const NOTE_TYPE = "vehir-note";

// Shape of the data we store in a note entry. The text field may be missing.
type NoteData = { text?: string };

// Walks the current branch backwards, so the newest thing found first wins.
// Returns null when the session has no note yet.
export function previousNote(ctx: ExtensionContext): string | null {
  const branch = ctx.sessionManager.getBranch();
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];

    if (entry.type === "compaction") {
      const summary = entry.summary.trim();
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
