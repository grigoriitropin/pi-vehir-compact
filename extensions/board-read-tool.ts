// Read the current branch's board and return its rendered text, without writing
// entries, exposing backend hashes, or closing the update window.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { BOARD_CARD_IDS } from "./board.ts";
import { readBoard } from "./board-storage.ts";
import { renderBoard } from "./board-render.ts";

const parameters = Type.Object({
  cardId: Type.Optional(Type.Union(BOARD_CARD_IDS.map((id) => Type.Literal(id)), {
    description: "Read only this card. Omit to read the complete board.",
  })),
}, { additionalProperties: false });
type BoardReadDetails = { entryId?: string | null; error?: string };

export function registerBoardReadTool(pi: ExtensionAPI): void {
  pi.registerTool<typeof parameters, BoardReadDetails>({
    name: "board_read",
    label: "Read board",
    description: "Read the current branch's memory board as mermaid flowchart source, or one card selected by cardId. Root node VehirBoard, one titled column node (colA/colB/colC) per column in a chain down to the root card and populated children (node text is the stored card text verbatim, single-line fields, no double quotes), explicit parent edges X --> X.Y, link edges (solid current, dotted outdated); empty cards are omitted and listed in a comment. Omit cardId for the complete board. Returns empty cards if no board has been stored on this branch.",
    promptSnippet: "Read the current memory board with board_read before preparing exact card diffs; it renders as mermaid flowchart source. Omit cardId for the complete board, or supply cardId to read one card.",
    parameters,
    async execute(_toolCallId, params, signal, _onUpdate, ctx) {
      try {
        if (signal?.aborted) throw new Error("board_read cancelled");
        if (params === null || typeof params !== "object" || Array.isArray(params)
          || Object.keys(params).some((key) => key !== "cardId")) {
          throw new Error("board_read: expected an object containing only optional cardId");
        }
        if (Object.hasOwn(params, "cardId")
          && (params.cardId === undefined || !BOARD_CARD_IDS.includes(params.cardId))) {
          throw new Error("board_read.cardId: must reference an existing board card ID");
        }
        const current = readBoard(ctx);
        if (!current.ok) throw new Error(current.error);
        const rendered = renderBoard(current.board, params.cardId);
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
