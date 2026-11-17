import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { piCompactTurnEnd, registerPiCompactHook, resetPiCompactPath } from "./pi-compact-path.ts";
import { vehirCompactTurnEnd, resetVehirCompactPath } from "./vehir-compact-path.ts";
import { isNoteWindowOpen, registerToolGuard } from "./note-window.ts";
import { registerTrustSection } from "./trust-section.ts";
import { describeUsage } from "./measure.ts";
import { registerNoteReadTool } from "./note-read-tool.ts";
import { registerNoteUpdateTool } from "./note-update-tool.ts";
import { previousNote } from "./previous-note.ts";
import { requestNoteUpdate } from "./note-request.ts";
import { shouldTriggerNow } from "./trigger.ts";
import { describeVehirCompactConfigError, loadVehirCompactConfig } from "./vehir-compact-config.ts";

export default function (pi: ExtensionAPI) {
  const statusConfigErrors = new Map<string, string>();

  function updateStatus(ctx: ExtensionContext): void {
    const result = loadVehirCompactConfig(ctx.cwd);
    const sessionId = ctx.sessionManager.getSessionId();
    if (!result.ok) {
      ctx.ui.setStatus("vehir", `${describeUsage(ctx)} · vehirCompact: config error`);
      if (statusConfigErrors.get(sessionId) !== result.error) {
        statusConfigErrors.set(sessionId, result.error);
        ctx.ui.notify(describeVehirCompactConfigError(result.error), "error");
      }
      return;
    }
    statusConfigErrors.delete(sessionId);
    const { noteThresholds, compactThreshold } = result.config;
    ctx.ui.setStatus("vehir", `${describeUsage(ctx)} · note: ${noteThresholds.join(", ")}% · compact: ${compactThreshold}%`);
  }

  pi.on("session_start", (_event, ctx) => updateStatus(ctx));

  // Refresh usage and configured thresholds after each model turn.
  pi.on("turn_end", (event, ctx) => {
    updateStatus(ctx);

    const piCompaction = piCompactTurnEnd(event, ctx);
    if (piCompaction) {
      resetPiCompactPath(ctx);
      resetVehirCompactPath(ctx);
      return piCompaction;
    }

    // Let both paths handle interrupted turns, without starting new requests.
    if (event.outcome !== "completed" || event.message.stopReason === "length") {
      return vehirCompactTurnEnd(pi, event, ctx);
    }
    if (isNoteWindowOpen(ctx)) return;

    const vehirCompaction = vehirCompactTurnEnd(pi, event, ctx);
    if (vehirCompaction) {
      resetPiCompactPath(ctx);
      resetVehirCompactPath(ctx);
      return vehirCompaction;
    }
    if (isNoteWindowOpen(ctx)) return;

    const trigger = shouldTriggerNow(ctx);
    if (trigger) {
      ctx.ui.notify(`vehir trigger at ${trigger.point}%`, "info");
      requestNoteUpdate(pi, ctx);
    }
  });

  // Manual check: /vehir-compact prints the current numbers and the note it finds.
  pi.registerCommand("vehir-compact", {
    description: "vehir-compact",
    handler: async (_args, ctx) => {
      const note = previousNote(ctx);
      ctx.ui.notify(`${describeUsage(ctx)} - note: ${note === null ? "none" : `${note.length} chars`}`, "info");
    },
  });

  registerNoteReadTool(pi);
  registerNoteUpdateTool(pi);
  registerPiCompactHook(pi);
  registerToolGuard(pi);
  registerTrustSection(pi);
}
