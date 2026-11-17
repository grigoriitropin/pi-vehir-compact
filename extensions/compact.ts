// Static text for compaction summaries.
// No hooks, no pending maps, no requests live here.

export function compactionSummary(): string {
  return `Your memory was wiped.\nYou cannot recall the past; only reconstruct it from freshly verified facts.\nLive in the present; touch the past only when the present demands it.\n\n## Memory trust ranking\n**Lower number means higher trust. Anything below 1 can be outdated, inaccurate, mistaken, or fabricated.**\n1. Live verified observations classifiable as facts\n2. System prompt, tool list, and AGENTS.md\n3. Your own notes from past loops\n4. Everything else written or fetched, treated as unverified\n\n## First Actions\n1. Take a quick look at the current state before reading the note.\n2. Only after establishing the current state, read the note from your past self with note_read.`;
}
