// Reads the vehirCompact section from pi settings and validates it strictly.
// No silent fixes: any malformed value is reported as an error.
// Defaults apply to absent fields, never to malformed values.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";

export const DEFAULT_NOTE_THRESHOLDS = [30, 60];
export const DEFAULT_COMPACT_THRESHOLD = 80;

export type VehirCompactConfig = {
  noteThresholds: number[];
  compactThreshold: number;
};

export type VehirCompactConfigResult =
  | { ok: true; config: VehirCompactConfig }
  | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readSettingsFile(path: string): Record<string, unknown> {
  let contents: string;
  try {
    contents = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch (error) {
    throw new Error(`${path}: invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isObject(parsed)) throw new Error(`${path}: settings must be a JSON object`);
  return parsed;
}

function readSection(path: string): Record<string, unknown> | undefined {
  const section = readSettingsFile(path)["vehirCompact"];
  if (section === undefined) return undefined;
  if (!isObject(section)) throw new Error(`${path}: vehirCompact must be an object`);
  return section;
}

export function loadVehirCompactConfig(cwd: string): VehirCompactConfigResult {
  const globalPath = join(getAgentDir(), "settings.json");
  const projectPath = join(cwd, CONFIG_DIR_NAME, "settings.json");
  let globalSection: Record<string, unknown> | undefined;
  let projectSection: Record<string, unknown> | undefined;
  try {
    globalSection = readSection(globalPath);
    projectSection = readSection(projectPath);
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }

  if (globalSection === undefined && projectSection === undefined) {
    return {
      ok: true,
      config: {
        noteThresholds: [...DEFAULT_NOTE_THRESHOLDS],
        compactThreshold: DEFAULT_COMPACT_THRESHOLD,
      },
    };
  }

  const merged: Record<string, unknown> = { ...(globalSection ?? {}), ...(projectSection ?? {}) };
  const notes = merged["noteThresholds"];
  const compact = merged["compactThreshold"];

  function invalid(message: string): VehirCompactConfigResult {
    const field = message.startsWith("vehirCompact.noteThresholds") ? "noteThresholds"
      : message.startsWith("vehirCompact.compactThreshold") ? "compactThreshold" : undefined;
    const path = field === undefined
      ? (projectSection !== undefined ? projectPath : globalPath)
      : (projectSection && Object.hasOwn(projectSection, field) ? projectPath : globalPath);
    return { ok: false, error: `${path}: ${message}` };
  }

  if (notes === undefined && compact === undefined) {
    return invalid("vehirCompact section must define noteThresholds or compactThreshold");
  }

  const effectiveNotes = notes === undefined ? DEFAULT_NOTE_THRESHOLDS : notes;
  const effectiveCompact = compact === undefined ? DEFAULT_COMPACT_THRESHOLD : compact;

  if (!Array.isArray(effectiveNotes)) {
    return invalid("vehirCompact.noteThresholds must be an array of integers");
  }
  if (effectiveNotes.length === 0) {
    return invalid("vehirCompact.noteThresholds must not be empty");
  }
  let previous = -Infinity;
  for (const entry of effectiveNotes) {
    if (!Number.isInteger(entry)) {
      return invalid("vehirCompact.noteThresholds must contain only integers");
    }
    const n = entry as number;
    if (n < 1 || n > 99) {
      return invalid("vehirCompact.noteThresholds values must be within 1-99");
    }
    if (n <= previous) {
      return invalid("vehirCompact.noteThresholds must be strictly increasing without duplicates");
    }
    previous = n;
  }
  if (!Number.isInteger(effectiveCompact)) {
    return invalid("vehirCompact.compactThreshold must be an integer");
  }
  const compactNumber = effectiveCompact as number;
  if (compactNumber < 1 || compactNumber > 99) {
    return invalid("vehirCompact.compactThreshold must be within 1-99");
  }
  const maxNote = Math.max(...(effectiveNotes as number[]));
  if (compactNumber <= maxNote) {
    return invalid("vehirCompact.compactThreshold must be above every noteThresholds value");
  }

  return {
    ok: true,
    config: {
      noteThresholds: [...(effectiveNotes as number[])],
      compactThreshold: compactNumber,
    },
  };
}

export function describeVehirCompactConfigError(error: string): string {
  return `vehirCompact config is broken: ${error}`;
}
