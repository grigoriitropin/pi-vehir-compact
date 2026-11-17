// Read the current branch's board and return its rendered text, without writing
// entries, exposing backend hashes, or closing the update window.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { readBoard } from "./board-storage.ts";
import { renderBoard } from "./board-render.ts";

const parameters = Type.Object({}, { additionalProperties: false });
type BoardReadDetails = { entryId?: string | null; error?: string };

export function registerBoardReadTool(pi: ExtensionAPI): void {
  pi.registerTool<typeof parameters, BoardReadDetails>({
    name: "board_read",
    label: "Read board",
    description: "Read the current branch's complete memory board: 30 cards in three fixed trees, with sources, relationships, timestamps, payload counts, and overflow or outdated-link markers. Returns an empty board if none has been stored on this branch.",
    promptSnippet: "Read the current memory board with board_read before preparing exact card diffs.",
    parameters,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      try {
        if (signal?.aborted) throw new Error("board_read cancelled");
        if (params === null || typeof params !== "object" || Array.isArray(params)
          || Object.keys(params).length !== 0) {
          throw new Error("board_read: expected an empty object");
        }
        const current = readBoard(ctx);
        if (!current.ok) throw new Error(current.error);
        const rendered = renderBoard(current.board);
        if (!rendered.ok) throw new Error(rendered.error);
        if (signal?.aborted) throw new Error("board_read cancelled");
        return {
          content: [{ type: "text" as const, text: rendered.text }],
          details: { entryId: current.entryId },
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
          details: { error: message },
        };
      }
    },
  });
}
