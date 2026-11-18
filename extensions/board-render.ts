// Render one board with fixed trees. Number source lines within each field;
// visual continuations do not receive another number or change stored text.

import { visibleWidth } from "@earendil-works/pi-tui";
import { BOARD_CARD_IDS, BOARD_PARENTS, type Board, type BoardCard, type CardId } from "./board.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters, validateBoard } from "./board-validation.ts";

export type BoardRenderResult = { ok: true; text: string } | { ok: false; error: string };

interface CardBox {
  sections: string[][];
}

const TEXT_WIDTH = 60;
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const TITLES = ["Goals and intentions", "Findings and assumptions", "Actions and results"];

function pad(text: string, width: number): string {
  return text + " ".repeat(width - visibleWidth(text));
}

function wrapLine(line: string): string[] {
  const characters = Array.from(graphemes.segment(line), ({ segment }) => segment);
  const lines: string[] = [];
  let start = 0;
  while (start < characters.length) {
    let end = start;
    let width = 0;
    let wordBoundary = start;
    while (end < characters.length && width + visibleWidth(characters[end]) <= TEXT_WIDTH) {
      width += visibleWidth(characters[end]);
      if (/^\s+$/u.test(characters[end])) wordBoundary = end + 1;
      end++;
    }
    // Keep whitespace intact: wrapping only inserts a visual boundary.
    if (end < characters.length && wordBoundary > start) end = wordBoundary;
    if (end === start) end++; // An indivisible grapheme must always make progress.
    lines.push(characters.slice(start, end).join(""));
    start = end;
  }
  return lines.length ? lines : [""];
}

function field(label: string, value: string): string[] {
  // Display controls visibly instead of allowing tabs or ESC to move borders.
  // This affects presentation only; the stored text and character count stay intact.
  if (!value) return [`${label}:`, "  │ —"];
  const lines = value.split(/\r\n|\r|\n/).map((line) => line.replace(
    /[\u0000-\u001f\u007f-\u009f]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  ));
  const digits = String(lines.length).length;
  return [`${label}:`, ...lines.flatMap((line, index) => wrapLine(line).map((part, continuation) =>
    `${continuation === 0 ? String(index + 1).padStart(digits) : " ".repeat(digits)} │ ${part}`))];
}

function measureCard(card: BoardCard): CardBox {
  const count = countCardCharacters(card);
  const header = [`${card.id} | ${count} / ${CARD_CHARACTER_ALLOWANCE}`];
  if (count > CARD_CHARACTER_ALLOWANCE) header.push("OVERFLOW: compress this card");
  let body: string[];
  switch (card.column) {
    case "A": body = [...field("Intention", card.intention), ...field("Why", card.why),
      ...field("Completion condition", card.completionCondition)]; break;
    case "B": body = [...field("Finding", card.finding), ...field("Status", card.status ?? ""),
      ...field("Evidence", card.evidence)]; break;
    case "C": body = [...field("Action", card.action), ...field("Result", card.result)]; break;
  }
  const sources = field("Sources", card.sources);
  const parent = BOARD_PARENTS[card.id];
  const relationships = [
    ...(parent === null ? [] : [`-> ${parent} [parent, fixed]`]),
    ...card.links.flatMap((link) => field(`-> ${link.targetId}`,
      link.description + (link.outdated ? " [OUTDATED LINK]" : ""))),
  ];
  const links = relationships.length === 0 ? ["Links: —"] : ["Links:", ...relationships];
  const sections = [header, body, sources, links, field("Updated", card.updatedAt ?? "")];
  return { sections };
}

function drawCard(box: CardBox): string[] {
  return box.sections.flatMap((section, index) =>
    section.map((text) => index === 0 ? text : `  ${text}`));
}

function drawTree(id: CardId, boxes: Map<CardId, CardBox>, prefix = "", last = true, root = true): string[] {
  const children = BOARD_CARD_IDS.filter((child) => BOARD_PARENTS[child] === id);
  const card = drawCard(boxes.get(id)!);
  const continuation = root ? "" : last ? "  " : "│ ";
  const lines = card.map((line, index) => prefix
    + (root ? "" : index === 0 ? (last ? "└─" : "├─") : continuation) + line);
  const childPrefix = prefix + continuation + "  ";
  children.forEach((child, index) => {
    // Separate blocks while keeping ancestor and parent branches continuous.
    lines.push(childPrefix + "│");
    lines.push(...drawTree(child, boxes, childPrefix, index === children.length - 1, false));
  });
  return lines;
}

export function renderBoard(value: unknown, cardId?: CardId): BoardRenderResult {
  const validation = validateBoard(value, { existing: true });
  if (!validation.ok) return { ok: false, error: `Cannot render board: ${validation.error}` };
  const board: Board = validation.board;
  if (cardId !== undefined) {
    if (!Object.hasOwn(board.cards, cardId)) {
      return { ok: false, error: `Cannot render board: unknown card ID ${cardId}` };
    }
    return { ok: true, text: drawCard(measureCard(board.cards[cardId])).join("\n") };
  }
  const boxes = new Map(BOARD_CARD_IDS.map((id) => [id, measureCard(board.cards[id])]));
  const columns = (["A", "B", "C"] as const).map((id, column) => {
    const lines = drawTree(id, boxes);
    const width = Math.max(visibleWidth(TITLES[column]), ...lines.map(visibleWidth));
    return { width, lines: [TITLES[column], "", ...lines] };
  });
  const result: string[] = [];
  const height = Math.max(...columns.map((column) => column.lines.length));
  for (let y = 0; y < height; y++) {
    result.push(columns.map((column) => pad(column.lines[y] ?? "", column.width)).join("    "));
  }
  return { ok: true, text: result.join("\n") };
}
