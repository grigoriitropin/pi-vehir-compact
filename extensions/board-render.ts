// Render one board as mermaid flowchart source — the single representation
// shown to the model. Structure: a chain per column, no subgraphs — root node
// VehirBoard, one titled node per column (colA/colB/colC), each column node
// leading to its root card A/B/C, then to populated children. Node text is
// the stored card text verbatim (one `field: value` line per field, single-
// line, no double quotes; an empty root shows only its ID). Edges: fixed
// parent hierarchy X --> X.Y plus links (solid current, dotted outdated).
// Empty cards are omitted and listed in a comment.

import { BOARD_CARD_IDS, BOARD_PARENTS, type Board, type BoardCard, type CardId } from "./board.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters, validateBoard } from "./board-validation.ts";

export type BoardRenderResult = { ok: true; text: string } | { ok: false; error: string };

const COLUMN_TITLES = {
  A: "Goals and intentions",
  B: "Findings and assumptions",
  C: "Actions and results",
} as const;

// Field order and names match the storage and the board_update patches.
export function cardFieldPairs(card: BoardCard): [string, string][] {
  switch (card.column) {
    case "A": return [
      ["intention", card.intention], ["why", card.why],
      ["completionCondition", card.completionCondition], ["sources", card.sources],
    ];
    case "B": return [
      ["finding", card.finding], ["status", card.status ?? ""],
      ["evidence", card.evidence], ["sources", card.sources],
    ];
    case "C": return [
      ["action", card.action], ["result", card.result], ["sources", card.sources],
    ];
  }
}

// Mirrors the populated/empty rule of validateBoard: a card with no text, no
// status, and no links is empty.
export function isPopulatedCard(card: BoardCard): boolean {
  return card.links.length > 0 || cardFieldPairs(card).some(([, value]) => value.trim() !== "");
}

function cardNodeText(card: BoardCard): string {
  return cardFieldPairs(card).map(([label, value]) => `${label}: ${value}`).join("\n");
}

function linkEdges(id: CardId, board: Board): string[] {
  return board.cards[id].links.map((link) => {
    const arrow = link.outdated ? "-.->" : "-->";
    return `${id} ${arrow}|${link.description}| ${link.targetId}`;
  });
}

function renderFull(board: Board): string {
  const lines = ["flowchart TB"];
  // Roots are always shown (they anchor the column); children only when populated.
  const shown = new Set<string>(["A", "B", "C"]);
  for (const id of BOARD_CARD_IDS) {
    if (isPopulatedCard(board.cards[id])) shown.add(id);
  }
  const empty = BOARD_CARD_IDS.filter((id) => !shown.has(id));
  lines.push("%% Memory board: 30 fixed cards in trees A, B, C. Parent of X.Y is X (fixed, automatic), drawn as explicit edges.");
  lines.push("%% Structure: chain per column, no subgraphs: VehirBoard --> colA/colB/colC (column title) --> root card A/B/C --> populated children.");
  lines.push("%% Node text is the stored card text verbatim: one line per field; values are single-line, no double quotes. An empty root card shows only its ID.");
  lines.push("%% Edges: X --> X.Y is the fixed parent hierarchy; other edges are links: solid = current, dotted = outdated (target changed; review and relink).");
  lines.push(`%% Payload limit: ${CARD_CHARACTER_ALLOWANCE} chars per card. Empty cards omitted: ${empty.join(", ") || "none"}`);
  lines.push(`VehirBoard["Vehir Board"]`);
  const overflow: string[] = [];
  for (const column of ["A", "B", "C"] as const) {
    const root = board.cards[column];
    const rootCharacters = countCardCharacters(root);
    if (rootCharacters > CARD_CHARACTER_ALLOWANCE) overflow.push(`${column} ${rootCharacters}/${CARD_CHARACTER_ALLOWANCE}`);
    lines.push(`col${column}["${COLUMN_TITLES[column]}"]`);
    lines.push(`VehirBoard --> col${column}`);
    lines.push(isPopulatedCard(root) ? `${column}["${cardNodeText(root)}"]` : `${column}["${column}"]`);
    lines.push(`col${column} --> ${column}`);
    const children = BOARD_CARD_IDS.filter((id) => id !== column && id.charAt(0) === column && shown.has(id));
    for (const id of children) {
      const characters = countCardCharacters(board.cards[id]);
      if (characters > CARD_CHARACTER_ALLOWANCE) overflow.push(`${id} ${characters}/${CARD_CHARACTER_ALLOWANCE}`);
      lines.push(`${id}["${cardNodeText(board.cards[id])}"]`);
    }
    for (const id of children) {
      const parent = BOARD_PARENTS[id];
      if (parent !== null && shown.has(parent)) lines.push(`${parent} --> ${id}`);
    }
    for (const id of children) {
      lines.push(...linkEdges(id, board));
    }
  }
  if (overflow.length > 0) {
    lines.push(`%% OVERFLOW: ${overflow.join("; ")} — compress ${overflow.length > 1 ? "these cards" : "this card"}`);
  }
  return lines.join("\n");
}

function renderCard(board: Board, id: CardId): string {
  const card = board.cards[id];
  const characters = countCardCharacters(card);
  if (!isPopulatedCard(card)) {
    return ["flowchart TB",
      `%% Card ${id} is empty (${characters}/${CARD_CHARACTER_ALLOWANCE} chars). Parent of X.Y is X.`].join("\n");
  }
  const column = card.column;
  const lines = ["flowchart TB",
    `%% Card ${id}: ${characters}/${CARD_CHARACTER_ALLOWANCE} chars. Parent of X.Y is X. Node text is the stored text verbatim.`];
  lines.push(`VehirBoard["Vehir Board"]`);
  lines.push(`col${column}["${COLUMN_TITLES[column]}"]`);
  lines.push(`VehirBoard --> col${column}`);
  // Chain the ancestors down to the requested card: colX --> X --> … --> parent.
  const ancestors: string[] = [];
  let ancestor = BOARD_PARENTS[id];
  while (ancestor !== null) {
    ancestors.unshift(ancestor);
    ancestor = BOARD_PARENTS[ancestor];
  }
  let previous = column;
  for (const ancestorId of ancestors) {
    const ancestorCard = board.cards[ancestorId];
    lines.push(isPopulatedCard(ancestorCard) ? `${ancestorId}["${cardNodeText(ancestorCard)}"]` : `${ancestorId}["${ancestorId}"]`);
    lines.push(`${previous} --> ${ancestorId}`);
    previous = ancestorId;
  }
  lines.push(`${id}["${cardNodeText(card)}"]`);
  lines.push(`${previous} --> ${id}`);
  lines.push(...linkEdges(id, board));
  return lines.join("\n");
}

export function renderBoard(value: unknown, cardId?: CardId): BoardRenderResult {
  const validation = validateBoard(value, { existing: true });
  if (!validation.ok) return { ok: false, error: `Cannot render board: ${validation.error}` };
  const board = validation.board;
  if (cardId !== undefined) {
    if (!Object.hasOwn(board.cards, cardId)) {
      return { ok: false, error: `Cannot render board: unknown card ID ${cardId}` };
    }
    return { ok: true, text: renderCard(board, cardId) };
  }
  return { ok: true, text: renderFull(board) };
}