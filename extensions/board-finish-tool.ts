// Explicitly finish an update window after saved payload changes.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readBoard } from "./board-storage.ts";
import { finishBoardWindow } from "./board-window.ts";

const parameters = Type.Object({}, { additionalProperties: false });
type BoardFinishDetails = { finished: boolean; entryId?: string; error?: string };

export function registerBoardFinishTool(pi: ExtensionAPI): void {
  pi.registerTool<typeof parameters, BoardFinishDetails>({
    name: "board_finish",
    label: "Finish board update",
    description: "Finish the open board update window after saving all changes with board_update. Requires a final change to intention, why, completionCondition, finding, status, evidence, action, or result since the window opened. Clearing fields or changing only sources or links does not count. Does not write a board snapshot.",
    promptSnippet: "Call board_finish after saving all requested board changes. board_update alone does not finish the update window.",
    parameters,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      try {
        if (signal?.aborted) throw new Error("board_finish cancelled");
        if (params === null || typeof params !== "object" || Array.isArray(params)
          || Object.keys(params).length !== 0) {
          throw new Error("board_finish: expected an empty object");
        }
        const current = readBoard(ctx);
        if (!current.ok) throw new Error(current.error);
        const result = finishBoardWindow(ctx, current.board, current.entryId);
        if (!result.ok) throw new Error(result.error);
        return {
          content: [{ type: "text" as const, text: "Board update finished." }],
          details: { finished: true, entryId: current.entryId! },
        };
      } catch (error) {
        let message = error instanceof Error ? error.message : String(error);
        try {
          ctx.ui.notify(message, "error");
        } catch (notifyError) {
          message += `; UI notification failed: ${notifyError instanceof Error ? notifyError.message : String(notifyError)}`;
          console.error(message);
        }
        return {
          isError: true,
          content: [{ type: "text" as const, text: message }],
          details: { finished: false, error: message },
        };
      }
    },
  });
}
