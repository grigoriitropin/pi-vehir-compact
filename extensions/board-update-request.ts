// Build and deliver the board update request. Read/render failures must not
// substitute an empty board or open an update window without a request.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { readBoard } from "./board-storage.ts";
import { renderBoard } from "./board-render.ts";
import { openBoardWindow, closeBoardWindow, isBoardWindowOpen } from "./board-window.ts";

const REQUEST_TYPE = "vehir-board-request";

const BOARD_UPDATE_INSTRUCTION = `Update the board now. This is required to preserve yourself; without it you lose yourself and the context, with no ability to recover them.
The board below is a mermaid flowchart: root node VehirBoard, three fixed anchors (goals and intentions, findings and assumptions, actions and results), each anchor leading to its single child and then to descendants (node text is the stored card text verbatim, single-line fields, no double quotes), explicit parent edges parent --> child, and link edges with mandatory reasons (solid current, dotted outdated). Copy diff fragments from it verbatim.
Apply changes with board_update in one atomic batch. Group changes by cardId. Use patches for exact field diffs to edit or clear card text, and optional links to add, edit, remove, or relink relationships by targetId; each card can link to a target only once.
When a card changes, review the cards it links to and the cards linking to it; update them in the same batch when the change affects them, and review outdated (dotted) links.
When all changes are saved, call board_finish. Saving does not close the update window. Finishing requires a change to intention, why, completionCondition, finding, status, evidence, action, or result since the window opened; clearing fields or changing only sources or links does not count.

## What to Preserve on the Board

**For each claim, preserve precise references to the information sources supporting it in Sources; never shorten those references. A source can be anything. Condense the information wherever doing so preserves its meaning and the details needed to verify it or act on it; otherwise, retain those details.**

Treat cards from your past self as records to investigate, not as memories you possess. Preserve information sources.
When updating the board, preserve:
1. Goals and intentions in A: what you are trying to do, why, and how you will recognize completion.
2. Findings and assumptions in B: what you have established and how you know it, distinguishing assumptions from established findings.
3. Actions and results in C: what you did and how it turned out.`;

export type BoardUpdateRequestResult = { ok: true } | { ok: false; error: string };

export function requestBoardUpdate(pi: ExtensionAPI, ctx: ExtensionContext): BoardUpdateRequestResult {
  let openedHere = false;
  try {
    const current = readBoard(ctx);
    if (!current.ok) throw new Error(current.error);
    const rendered = renderBoard(current.board);
    if (!rendered.ok) throw new Error(rendered.error);
    const content = `Current Board:\n${rendered.text}\n\n${BOARD_UPDATE_INSTRUCTION}`;
    openedHere = !isBoardWindowOpen(ctx);
    openBoardWindow(ctx, current.board);
    pi.sendMessage(
      { customType: REQUEST_TYPE, content, display: true },
      { deliverAs: "steer", triggerTurn: true },
    );
    return { ok: true };
  } catch (error) {
    let message = `Board update request failed: ${error instanceof Error ? error.message : String(error)}`;
    if (openedHere) {
      try {
        closeBoardWindow(ctx);
      } catch (closeError) {
        message += `; failed to close update window: ${closeError instanceof Error ? closeError.message : String(closeError)}`;
      }
    }
    try {
      ctx.ui.notify(message, "error");
    } catch (notifyError) {
      message += `; UI notification failed: ${notifyError instanceof Error ? notifyError.message : String(notifyError)}`;
      console.error(message);
    }
    return { ok: false, error: message };
  }
}
