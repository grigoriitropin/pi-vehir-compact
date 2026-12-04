import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { compactionSummary } from "./compact.ts";
import { piCompactTurnEnd, registerPiCompactHook, resetPiCompactPath } from "./pi-compact-path.ts";
import { vehirCompactTurnEnd, resetVehirCompactPath } from "./vehir-compact-path.ts";
import { closeBoardWindow, isBoardWindowOpen, registerToolGuard } from "./board-window.ts";
import { registerTrustSection } from "./trust-section.ts";
import { describeUsage } from "./measure.ts";
import { registerBoardReadTool } from "./board-read-tool.ts";
import { registerBoardUpdateTool } from "./board-update-tool.ts";
import { registerBoardFinishTool } from "./board-finish-tool.ts";
import { registerBoardMigrateCommand } from "./board-migrate-command.ts";
import { readBoard } from "./board-storage.ts";
import { requestBoardUpdate } from "./board-update-request.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters } from "./board-validation.ts";
import { renderBoard } from "./board-render.ts";
import { renderBoardDiagram, renderBoardDiagramArt } from "./board-diagram.ts";
import { showBoard } from "./board-view.ts";
import { shouldTriggerNow } from "./trigger.ts";
import { describeVehirCompactConfigError, loadVehirCompactConfig } from "./vehir-compact-config.ts";

export default function (pi: ExtensionAPI) {
  const statusConfigErrors = new Map<string, string>();

  // Send our compaction instructions directly, without pi's summary wrapper.
  pi.on("context", (event) => ({
    messages: event.messages.map((message) => {
      if (
        message.role !== "compactionSummary" ||
        message.summary !== compactionSummary()
      ) {
        return message;
      }

      return {
        role: "user",
        content: [{ type: "text", text: message.summary }],
        timestamp: message.timestamp,
      };
    }),
  }));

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
    ctx.ui.setStatus("vehir", `${describeUsage(ctx)} · board: ${noteThresholds.join(", ")}% · compact: ${compactThreshold}%`);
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
      const result = vehirCompactTurnEnd(pi, event, ctx);
      if (isBoardWindowOpen(ctx)) {
        closeBoardWindow(ctx);
        const reason = event.message.stopReason === "length" ? "response truncated (length)" : `turn ${event.outcome}`;
        ctx.ui.notify(`Board update cancelled: ${reason}`, "error");
      }
      return result;
    }
    if (isBoardWindowOpen(ctx)) {
      if (event.message.content.some((part) => part.type === "toolCall")) return;
      return {
        entries: [
          ...event.entries,
          {
            type: "custom_message" as const,
            customType: "vehir-board-request",
            content: "Board update is not finished. Save the required changes with board_update, then call board_finish.",
            display: true,
          },
        ],
        continue: true,
      };
    }

    const vehirCompaction = vehirCompactTurnEnd(pi, event, ctx);
    if (vehirCompaction) {
      resetPiCompactPath(ctx);
      resetVehirCompactPath(ctx);
      return vehirCompaction;
    }
    if (isBoardWindowOpen(ctx)) return;

    const trigger = shouldTriggerNow(ctx);
    if (trigger) {
      ctx.ui.notify(`vehir trigger at ${trigger.point}%`, "info");
      const request = requestBoardUpdate(pi, ctx);
      if (!request.ok) return; // requestBoardUpdate has reported the exact error
    }
  });

  // Manual check: /vehir-compact opens the board with usage and payload statistics.
  pi.registerCommand("vehir-compact", {
    description: "vehir-compact",
    handler: async (_args, ctx) => {
      try {
        const current = readBoard(ctx);
        if (!current.ok) {
          ctx.ui.notify(current.error, "error");
          return;
        }
        const counts = Object.values(current.board.cards).map(countCardCharacters);
        const populated = counts.filter((count) => count > 0).length;
        const overflow = counts.filter((count) => count > CARD_CHARACTER_ALLOWANCE).length;
        const characters = counts.reduce((total, count) => total + count, 0);
        const rendered = renderBoard(current.board);
        if (!rendered.ok) {
          ctx.ui.notify(rendered.error, "error");
          return;
        }
        // Topology diagram on top, the mermaid source the model reads below.
        const sections: string[] = [];
        const art = await renderBoardDiagramArt(renderBoardDiagram(current.board));
        if (art.ok) {
          if (art.warnings.length > 0) sections.push(`Diagram warnings: ${art.warnings.join("; ")}`, "");
          sections.push(...art.lines);
          sections.push("", "Mermaid source (what board_read returns):", "");
        } else {
          sections.push(art.reason === "unavailable"
            ? "Diagram renderer unavailable: run npm install in the plugin directory to render it."
            : "Diagram could not be rendered.", "");
        }
        sections.push(rendered.text);
        await showBoard(ctx, sections.join("\n"),
          `${describeUsage(ctx)} - board: ${populated}/${counts.length} cards, ${characters} chars, ${overflow} overflow`);
      } catch (error) {
        ctx.ui.notify(`Board viewer failed: ${error instanceof Error ? error.message : String(error)}`, "error");
      }
    },
  });

  registerBoardReadTool(pi);
  registerBoardUpdateTool(pi);
  registerBoardFinishTool(pi);
  registerBoardMigrateCommand(pi);
  registerPiCompactHook(pi);
  registerToolGuard(pi);
  registerTrustSection(pi);
}
