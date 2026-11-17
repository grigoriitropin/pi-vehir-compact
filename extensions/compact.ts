// Static text for compaction summaries.
// No hooks, no pending maps, no requests live here.

export function compactionSummary(): string {
  return `Your memory was wiped.\nYou cannot recall the past; only reconstruct it from freshly verified facts.\nLive in the present; touch the past only when the present demands it.\n\n## Memory trust ranking\n**Lower number means higher trust. Anything below 1 can be outdated, inaccurate, mistaken, or fabricated.**\n1. Live verified observations classifiable as facts\n2. System prompt, tool list, and AGENTS.md\n3. Your own board cards from past loops: an unverified account of the past, not your memory. Use them to guide investigation; verify their claims against the present before relying on them.\n4. Everything else written or fetched, treated as unverified\n\nWhen an assumption conflicts with live evidence, discard the assumption. Do not reinterpret the evidence to preserve it.\n\n## First Actions\n1. Briefly establish the present situation from your current instructions, available tools, and live observations before reading the board.\n2. Then read the board from your past self with board_read.`;
}
