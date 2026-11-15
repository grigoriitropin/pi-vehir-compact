// Trigger rule: two fixed points (30% and 60%). Each point fires once per window cycle.
// The two points are handled by the same loop, with no per-point special cases.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { HIGH_PERCENT, LOW_PERCENT, readUsage } from "./measure.ts";

const THRESHOLDS = [LOW_PERCENT, HIGH_PERCENT];

// Which thresholds already fired in the current cycle, per session.
const fired = new Map<string, Set<number>>();

// Returns null when there is no trigger this turn, otherwise the fired point.
export function shouldTriggerNow(ctx: ExtensionContext): { point: number } | null {
  const usage = readUsage(ctx);
  if (!usage) return null; // no numbers this turn: do nothing

  const key = ctx.sessionManager.getSessionId();
  const done = fired.get(key) ?? new Set<number>();
  fired.set(key, done);

  const reached: number[] = [];
  for (const threshold of THRESHOLDS) {
    if (usage.percent < threshold) {
      done.delete(threshold); // percent dropped under the point: point is free again
      continue;
    }
    if (!done.has(threshold)) {
      reached.push(threshold); // percent is at or over the point and it has not fired yet
    }
  }

  if (reached.length === 0) return null;

  for (const threshold of reached) {
    done.add(threshold); // every reached point is marked done, but only one trigger
  }
  return { point: reached[reached.length - 1] };
}
