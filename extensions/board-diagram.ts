// Human-facing topology diagram for the /vehir-compact overlay. Structure
// mirrors the model view 1:1: chain per column, no subgraphs — VehirBoard -->
// colA/colB/colC (column title) --> root card A/B/C --> populated children,
// with explicit parent edges. A separate mermaid source from the model view:
// lovely-mermaid (the renderer Pi uses) rejects dots in node IDs, splits
// statements per line, and wraps node labels to 24 columns x 4 lines, so the
// diagram carries IDs and payload counts instead of card text. Rendering
// degrades gracefully when the optional lovely-mermaid dependency is not
// installed.

import { BOARD_CARD_IDS, BOARD_PARENTS, type Board } from "./board.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters } from "./board-validation.ts";
import { isPopulatedCard } from "./board-render.ts";

const COLUMN_TITLES = {
  A: "Goals and intentions",
  B: "Findings and assumptions",
  C: "Actions and results",
} as const;

// lovely-mermaid identifiers allow alphanumerics and underscores only.
const diagramId = (id: string): string => id.replaceAll(".", "_");

// Terminal-safe label: double quotes would end the mermaid string and control
// characters paint broken boxes, so both collapse to spaces.
function safeLabel(text: string): string {
  return text.replace(/["\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim();
}

export function renderBoardDiagram(board: Board): string {
  const shown = new Set<string>(["A", "B", "C"]);
  for (const id of BOARD_CARD_IDS) {
    if (isPopulatedCard(board.cards[id])) shown.add(id);
  }
  const lines = ["flowchart TB", `VehirBoard["Vehir Board"]`];
  for (const column of ["A", "B", "C"] as const) {
    lines.push(`col${column}["${COLUMN_TITLES[column]}"]`);
    lines.push(`VehirBoard --> col${column}`);
    lines.push(`col${column} --> ${diagramId(column)}`);
    // Roots anchor every column and are always drawn; children when populated.
    const columnIds = [column, ...BOARD_CARD_IDS.filter((id) => id !== column && id.charAt(0) === column && shown.has(id))];
    for (const id of columnIds) {
      const characters = countCardCharacters(board.cards[id]);
      const overflow = characters > CARD_CHARACTER_ALLOWANCE ? " !" : "";
      lines.push(`${diagramId(id)}["${id} ${characters}/${CARD_CHARACTER_ALLOWANCE}${overflow}"]`);
    }
    // Parent edges only between shown nodes; empty cards stay out of the map.
    for (const id of columnIds) {
      if (id === column) continue;
      const parent = BOARD_PARENTS[id];
      if (parent === null || !shown.has(parent)) continue;
      lines.push(`${diagramId(parent)} --> ${diagramId(id)}`);
    }
    for (const id of columnIds) {
      for (const link of board.cards[id].links) {
        const label = safeLabel(link.description);
        const arrow = link.outdated ? `-.->|${label}|` : `-->|${label}|`;
        lines.push(`${diagramId(id)} ${arrow} ${diagramId(link.targetId)}`);
      }
    }
  }
  return lines.join("\n");
}

export type BoardDiagramResult =
  | { ok: true; lines: string[]; warnings: string[] }
  | { ok: false; reason: "unavailable" | "failed" };

interface MermaidRenderer {
  render(source: string): { plain: string[]; warnings: string[] } | null;
}

let renderer: Promise<MermaidRenderer | null> | undefined;

export function renderBoardDiagramArt(source: string): Promise<BoardDiagramResult> {
  // The import is optional: without the dependency the overlay shows the
  // mermaid source alone instead of failing the command.
  renderer ??= (import("lovely-mermaid") as Promise<MermaidRenderer>).catch(() => null);
  return renderer.then((module) => {
    if (module === null) return { ok: false, reason: "unavailable" };
    const art = module.render(source);
    if (art === null) return { ok: false, reason: "failed" };
    return { ok: true, lines: art.plain, warnings: art.warnings };
  });
}