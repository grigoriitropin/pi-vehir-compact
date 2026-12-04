// Render one board as mermaid flowchart source — the single representation
// shown to the model. Nodes are cards; node text is the stored card text
// verbatim (single-line fields, no double quotes), one `field: value` line
// per field. Edges are links: solid current, dotted outdated. Empty cards are
// omitted from the graph and listed in a comment.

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
  const empty = BOARD_CARD_IDS.filter((id) => !isPopulatedCard(board.cards[id]));
  lines.push("%% Memory board: 30 fixed cards in trees A, B, C. Parent of X.Y is X (fixed, automatic).");
  lines.push("%% Node text is the stored card text verbatim: one line per field; values are single-line, no double quotes.");
  lines.push("%% Edges are links: solid = current, dotted = outdated (target changed; review and relink).");
  lines.push(`%% Payload limit: ${CARD_CHARACTER_ALLOWANCE} chars per card. Empty cards: ${empty.join(", ") || "none"}`);
  // Column roots carry the title; a populated root card renders with its
  // fields in the card loop below instead.
  for (const column of ["A", "B", "C"] as const) {
    if (!isPopulatedCard(board.cards[column])) lines.push(`${column}["${COLUMN_TITLES[column]}"]`);
  }
  const overflow: string[] = [];
  for (const id of BOARD_CARD_IDS) {
    const card = board.cards[id];
    if (!isPopulatedCard(card)) continue;
    const characters = countCardCharacters(card);
    if (characters > CARD_CHARACTER_ALLOWANCE) overflow.push(`${id} ${characters}/${CARD_CHARACTER_ALLOWANCE}`);
    lines.push(`${id}["${cardNodeText(card)}"]`);
  }
  for (const id of BOARD_CARD_IDS) {
    lines.push(...linkEdges(id, board));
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
  const lines = ["flowchart TB",
    `%% Card ${id}: ${characters}/${CARD_CHARACTER_ALLOWANCE} chars. Parent of X.Y is X. Node text is the stored text verbatim.`];
  const parent = BOARD_PARENTS[id];
  if (parent !== null) lines.push(`${parent}["${COLUMN_TITLES[card.column]}"]`);
  lines.push(`${id}["${cardNodeText(card)}"]`);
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