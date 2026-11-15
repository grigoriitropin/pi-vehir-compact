// Asks pi "how big is the context right now" and turns the answer into either
// three numbers or a display string. Nothing else lives in this file.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

// The two fixed thresholds: 30% and 60% of the context window.
// TEMP TEST VALUES - restore to 30 and 60 after the test.
export const LOW_PERCENT = 1;
export const HIGH_PERCENT = 2;

// The three numbers we need from pi.
export type Usage = {
  tokens: number; // context size in tokens
  window: number; // model context window size
  percent: number; // tokens / window * 100, calculated by pi
};

// Returns null when the size is not known yet: right after a compaction pi does
// not know the new size until the model answers once.
export function readUsage(ctx: ExtensionContext): Usage | null {
  const usage = ctx.getContextUsage();
  if (!usage) return null;
  if (usage.tokens === null || usage.percent === null) return null;
  return {
    tokens: usage.tokens,
    window: usage.contextWindow,
    percent: usage.percent,
  };
}

// Display line, for example: context: 34.2% (68 400 / 200 000) - crossed 30%
export function describeUsage(ctx: ExtensionContext): string {
  const usage = readUsage(ctx);
  if (!usage) return "context: unknown (waiting for a model answer)";

  const marks: string[] = [];
  if (usage.percent >= LOW_PERCENT) marks.push(`crossed ${LOW_PERCENT}%`);
  if (usage.percent >= HIGH_PERCENT) marks.push(`crossed ${HIGH_PERCENT}%`);
  const suffix = marks.length > 0 ? ` — ${marks.join(", ")}` : "";

  return `context: ${usage.percent.toFixed(1)}% (${usage.tokens.toLocaleString("en-US")} / ${usage.window.toLocaleString("en-US")})${suffix}`;
}
