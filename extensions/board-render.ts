// Render one board with fixed trees. Preserve authored line breaks; never wrap
// or truncate payload. Widths are terminal cells, not JavaScript string lengths.

import { visibleWidth } from "@earendil-works/pi-tui";
import { BOARD_CARD_IDS, BOARD_PARENTS, type Board, type BoardCard, type CardId } from "./board.ts";
import { CARD_CHARACTER_ALLOWANCE, countCardCharacters, validateBoard } from "./board-validation.ts";

export type BoardRenderResult = { ok: true; text: string } | { ok: false; error: string };

interface CardBox {
  sections: string[][];
  width: number;
  height: number;
}

interface Tree {
  id: CardId;
  children: Tree[];
  width: number;
  x: number;
}

const GAP = 3;
const TITLES = ["Goals and intentions", "Findings and assumptions", "Actions and results"];

function pad(text: string, width: number): string {
  return text + " ".repeat(width - visibleWidth(text));
}

function center(text: string, width: number): string {
  const left = Math.floor((width - visibleWidth(text)) / 2);
  return pad(" ".repeat(left) + text, width);
}

function field(label: string, value: string): string[] {
  // Display controls visibly instead of allowing tabs or ESC to move borders.
  // This affects presentation only; the stored text and character count stay intact.
  const lines = (value || "—").split(/\r\n|\r|\n/).map((line) => line.replace(
    /[\u0000-\u001f\u007f-\u009f]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  ));
  return [`${label}: ${lines[0]}`, ...lines.slice(1).map((line) => `  ${line}`)];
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
  const links = card.links.length === 0 ? ["Links: —"] : ["Links:", ...card.links.flatMap((link, i) =>
    field(`[${i}] -> ${link.targetId}`, link.description + (link.outdated ? " [OUTDATED LINK]" : "")))];
  const sections = [header, body, sources, links, field("Updated", card.updatedAt ?? "")];
  let inner = Math.max(33, ...sections.flat().map(visibleWidth));
  // Odd widths keep both card and subtree centers on an exact character cell.
  if (inner % 2 === 0) inner++;
  // Reserve a normal payload area for 1000 characters, while allowing authored
  // line breaks and long unwrapped lines to expand it further.
  const reserve = Math.max(0, Math.ceil(CARD_CHARACTER_ALLOWANCE / inner)
    - body.length - sources.length - links.length);
  body.push(...Array<string>(reserve).fill(""));
  return { sections, width: inner + 4, height: sections.reduce((sum, section) => sum + section.length, 0) + 6 };
}

function drawCard(box: CardBox, height: number, incoming: boolean, outgoing: boolean): string[] {
  const line = (left: string, middle: string, right: string) => left + middle.repeat(box.width - 2) + right;
  const border = (top: boolean, connected: boolean) => {
    const chars = Array.from(line(top ? "┌" : "└", "─", top ? "┐" : "┘"));
    if (connected) chars[Math.floor(box.width / 2)] = top ? "┴" : "┬";
    return chars.join("");
  };
  const result = [border(true, incoming)];
  box.sections.forEach((section, i) => {
    const lines = [...section];
    if (i === 1) lines.push(...Array<string>(height - box.height).fill(""));
    result.push(...lines.map((text) => `│ ${pad(text, box.width - 4)} │`));
    if (i < box.sections.length - 1) result.push(line("├", "─", "┤"));
  });
  result.push(border(false, outgoing));
  return result;
}

function measureTree(id: CardId, boxes: Map<CardId, CardBox>): Tree {
  const children = BOARD_CARD_IDS.filter((child) => BOARD_PARENTS[child] === id)
    .map((child) => measureTree(child, boxes));
  const childrenWidth = children.reduce((sum, child) => sum + child.width, 0)
    + Math.max(0, children.length - 1) * GAP;
  return { id, children, width: Math.max(boxes.get(id)!.width, childrenWidth), x: 0 };
}

function placeTree(tree: Tree, x: number, levels: Tree[][], depth = 0): void {
  tree.x = x;
  (levels[depth] ??= []).push(tree);
  const childrenWidth = tree.children.reduce((sum, child) => sum + child.width, 0)
    + Math.max(0, tree.children.length - 1) * GAP;
  let next = x + Math.floor((tree.width - childrenWidth) / 2);
  for (const child of tree.children) {
    placeTree(child, next, levels, depth + 1);
    next += child.width + GAP;
  }
}

function nodeCenter(node: Tree): number {
  return node.x + Math.floor(node.width / 2);
}

function drawConnectors(nodes: Tree[], width: number): string[] {
  const rows = Array.from({ length: 3 }, () => Array<string>(width).fill(" "));
  for (const node of nodes) {
    if (!node.children.length) continue;
    const parent = nodeCenter(node);
    const children = node.children.map(nodeCenter);
    rows[0][parent] = "│";
    const left = Math.min(parent, ...children), right = Math.max(parent, ...children);
    for (let x = left; x <= right; x++) {
      const up = x === parent, down = children.includes(x);
      rows[1][x] = up && down ? "┼" : up ? (x === left ? "└" : x === right ? "┘" : "┴")
        : down ? (x === left ? "┌" : x === right ? "┐" : "┬") : "─";
    }
    for (const child of children) rows[2][child] = "│";
  }
  return rows.map((row) => row.join(""));
}

export function renderBoard(value: unknown): BoardRenderResult {
  const validation = validateBoard(value);
  if (!validation.ok) return { ok: false, error: `Cannot render board: ${validation.error}` };
  const board: Board = validation.board;
  const boxes = new Map(BOARD_CARD_IDS.map((id) => [id, measureCard(board.cards[id])]));
  const trees = (["A1", "B1", "C1"] as const).map((id) => measureTree(id, boxes));
  const levels = trees.map((tree) => {
    const rows: Tree[][] = [];
    placeTree(tree, 0, rows);
    return rows;
  });
  const heights = [0, 1, 2].map((depth) => Math.max(...levels.flatMap((tree) =>
    tree[depth].map((node) => boxes.get(node.id)!.height))));
  const columns = trees.map((tree, column) => {
    const lines = [center(TITLES[column], tree.width), " ".repeat(tree.width)];
    for (let depth = 0; depth < 3; depth++) {
      const nodes = levels[column][depth];
      const cards = nodes.map((node) => {
        const box = boxes.get(node.id)!;
        return { x: nodeCenter(node) - Math.floor(box.width / 2),
          lines: drawCard(box, heights[depth], depth > 0, node.children.length > 0) };
      });
      for (let y = 0; y < heights[depth]; y++) {
        let line = "";
        for (const card of cards) line += " ".repeat(card.x - visibleWidth(line)) + card.lines[y];
        lines.push(pad(line, tree.width));
      }
      if (depth < 2) lines.push(...drawConnectors(nodes, tree.width));
    }
    return lines;
  });
  const border = (left: string, joint: string, right: string) => left
    + trees.map((tree) => "─".repeat(tree.width + 2)).join(joint) + right;
  const result = [border("┌", "┬", "┐")];
  for (let y = 0; y < columns[0].length; y++) {
    result.push("│ " + columns.map((column) => column[y]).join(" │ ") + " │");
  }
  result.push(border("└", "┴", "┘"));
  return { ok: true, text: result.join("\n") };
}
