// Terminal diagram for the /vehir-compact overlay.

import { ANCHORS, BOARD_ROOT, CARD_TEXT_ALLOWANCE, LINK_BUDGET, ancestorsOf, isAnchor, type Board } from "./board.ts";
import { countCardCharacters, countLinkCharacters } from "./board-validation.ts";
import { descendantsOf, visibleBoardIds } from "./board-render.ts";

function diagramId(id: string): string {
  return isAnchor(id) ? `category_${ANCHORS.indexOf(id)}` : `card_${id}`;
}

export function renderBoardDiagram(board: Board): string {
  const shown = visibleBoardIds(board);
  for (const card of Object.values(board.cards)) {
    for (const link of card.links) {
      shown.add(link.targetId);
      for (const parent of ancestorsOf(board, link.targetId)) shown.add(parent);
    }
  }

  const lines = ["flowchart TB", `${BOARD_ROOT}["Vehir Board"]`];
  for (const anchor of ANCHORS) {
    lines.push(`subgraph ${diagramId(anchor)}["${anchor}"]`);
    const subtree = descendantsOf(board, anchor).filter((id) => shown.has(id));
    for (const id of subtree) {
      const card = board.cards[id];
      const characters = countCardCharacters(card);
      const linkChars = countLinkCharacters(card);
      const overflow = characters > CARD_TEXT_ALLOWANCE || linkChars > LINK_BUDGET ? " !" : "";
      lines.push(`  ${diagramId(id)}["${id} ${characters}/${CARD_TEXT_ALLOWANCE} links ${linkChars}/${LINK_BUDGET}${overflow}"]`);
      if (card.parent !== null && card.parent !== anchor) {
        lines.push(`  ${diagramId(card.parent)} --> ${diagramId(id)}`);
      }
    }
    lines.push("end");
  }

  for (const anchor of ANCHORS) {
    lines.push(`${BOARD_ROOT} --> ${diagramId(anchor)}`);
  }
  return lines.join("\n");
}

export type BoardDiagramResult =
  | { ok: true; lines: string[]; warnings: string[] }
  | { ok: false; reason: string };

export async function renderBoardDiagramArt(source: string): Promise<BoardDiagramResult> {
  try {
    const { render } = await import("lovely-mermaid");
    const art = render(source);
    if (art === null) return { ok: false, reason: "lovely-mermaid returned no diagram" };
    return { ok: true, lines: art.plain, warnings: art.warnings };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
