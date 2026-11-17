// Trigger rules from vehirCompact config: arbitrary note points plus one compact point.
// Each point fires once per window cycle.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readUsage } from "./measure.ts";
import { loadVehirCompactConfig } from "./vehir-compact-config.ts";

// Which note thresholds already fired in the current cycle, per session.
const firedNotes = new Map<string, Set<number>>();

// Sessions where the compact threshold already fired in the current cycle.
const firedCompact = new Set<string>();

function configFor(ctx: ExtensionContext) {
  const result = loadVehirCompactConfig(ctx.cwd);
  return result.ok ? result.config : null;
}

// Returns null when there is no note trigger this turn, otherwise the fired point.
export function shouldTriggerNow(ctx: ExtensionContext): { point: number } | null {
  const config = configFor(ctx);
  if (!config) return null; // index.ts reports config errors
  const usage = readUsage(ctx);
  if (!usage) return null; // no numbers this turn: do nothing

  const key = ctx.sessionManager.getSessionId();
  const done = firedNotes.get(key) ?? new Set<number>();
  firedNotes.set(key, done);

  const reached: number[] = [];
  for (const threshold of config.noteThresholds) {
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

// Returns null when there is no compact trigger this turn, otherwise the fired point.
export function shouldCompactNow(ctx: ExtensionContext): { point: number } | null {
  const config = configFor(ctx);
  if (!config) return null; // index.ts reports config errors
  const usage = readUsage(ctx);
  if (!usage) return null; // no numbers this turn: do nothing

  const key = ctx.sessionManager.getSessionId();
  if (usage.percent < config.compactThreshold) {
    firedCompact.delete(key); // percent dropped under the point: point is free again
    return null;
  }
  if (firedCompact.has(key)) return null;
  firedCompact.add(key);
  return { point: config.compactThreshold };
}
