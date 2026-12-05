// Render one board as mermaid flowchart source — the single representation
// shown to the model. Structure: root VehirBoard, three fixed anchors (goals
// and intentions, findings and assumptions, actions and results), each anchor
// leading to its single child, then to that child's descendants. Cards are
// addressed by unique names (ASCII letters, digits, underscore). Node text is
// the stored card text verbatim (one `field: value` line per field, single-
// line, no double quotes; an empty card shows only its name). Edges: fixed
// parent hierarchy parent --> child plus links (solid current, dotted
// outdated). Empty cards are omitted and listed in a comment.

import { ANCHORS, BOARD_ROOT, CARD_TEXT_ALLOWANCE, LINK_BUDGET, ancestorsOf, cardIds, childrenOf, isAnchor,
  type Board, type BoardCard } from "./board.ts";
import { countCardCharacters, countLinkCharacters, validateBoard } from "./board-validation.ts";

export type BoardRenderResult = { ok: true; text: string } | { ok: false; error: string };

// Field order and names match the storage and the board_update patches.
export function cardFieldPairs(card: BoardCard): [string, string][] {
  return [
    ["intention", card.intention], ["why", card.why],
    ["completionCondition", card.completionCondition],
    ["finding", card.finding], ["status", card.status ?? ""],
    ["evidence", card.evidence],
    ["action", card.action], ["result", card.result],
    ["sources", card.sources],
  ];
}

// Mirrors the populated/empty rule of validateBoard: a card with no text, no
// status, and no links is empty.
export function isPopulatedCard(card: BoardCard): boolean {
  return card.links.length > 0 || cardFieldPairs(card).some(([, value]) => value.trim() !== "");
}

function cardNodeText(card: BoardCard): string {
  return cardFieldPairs(card).map(([label, value]) => `${label}: ${value}`).join("\n");
}

function linkEdges(id: string, board: Board): string[] {
  return board.cards[id].links.map((link) => {
    const arrow = link.outdated ? "-.->" : "-->";
    return `${boardNodeId(board, id)} ${arrow}|${link.description}| ${boardNodeId(board, link.targetId)}`;
  });
}

export function visibleBoardIds(board: Board): Set<string> {
  const shown = new Set<string>(ANCHORS);
  for (const id of cardIds(board)) {
    if (!isPopulatedCard(board.cards[id])) continue;
    shown.add(id);
    for (const ancestor of ancestorsOf(board, id)) shown.add(ancestor);
  }
  return shown;
}

export function boardNodeId(board: Board, id: string): string {
  if (!isAnchor(id)) return id;
  let safeId = id.replaceAll(" ", "_");
  while (Object.hasOwn(board.cards, safeId)) safeId += "_";
  return safeId;
}

export function descendantsOf(board: Board, id: string): string[] {
  const result: string[] = [];
  const queue = childrenOf(board, id);
  while (queue.length > 0) {
    const next = queue.shift()!;
    result.push(next);
    queue.push(...childrenOf(board, next));
  }
  return result;
}

function renderFull(board: Board): string {
  const lines = ["flowchart TB"];
  const shown = visibleBoardIds(board);
  const empty = cardIds(board).filter((id) => !shown.has(id));
  lines.push("%% Memory board: cards addressed by unique names under three fixed anchors.");
  lines.push("%% Structure: VehirBoard --> anchor --> its single child --> descendants. Parent of a card is fixed and drawn as an explicit edge.");
  lines.push("%% Node text is the stored card text verbatim: one line per field; values are single-line, no double quotes. An empty card shows only its name.");
  lines.push("%% Edges: parent --> child is the fixed hierarchy; other edges are links: solid = current, dotted = outdated (target changed; review and relink).");
  lines.push(`%% Payload limit: ${CARD_TEXT_ALLOWANCE} chars per card; ${LINK_BUDGET} chars per card for link descriptions. Empty cards omitted: ${empty.join(", ") || "none"}`);
  lines.push(`${BOARD_ROOT}["${BOARD_ROOT}"]`);
  const overflow: string[] = [];
  for (const anchor of ANCHORS) {
    const anchorId = boardNodeId(board, anchor);
    const anchorCard = board.cards[anchor];
    const label = isPopulatedCard(anchorCard) ? `${anchor}\n${cardNodeText(anchorCard)}` : anchor;
    lines.push(`${anchorId}["${label}"]`, `${BOARD_ROOT} --> ${anchorId}`);
    const subtree = descendantsOf(board, anchor).filter((id) => shown.has(id));
    for (const id of subtree) {
      const characters = countCardCharacters(board.cards[id]);
      const linkChars = countLinkCharacters(board.cards[id]);
      if (characters > CARD_TEXT_ALLOWANCE) overflow.push(`${id} ${characters}/${CARD_TEXT_ALLOWANCE}`);
      if (linkChars > LINK_BUDGET) overflow.push(`${id} links ${linkChars}/${LINK_BUDGET}`);
      const card = board.cards[id];
      lines.push(`${id}["${isPopulatedCard(card) ? cardNodeText(card) : id}"]`);
    }
    for (const id of subtree) {
      const parent = board.cards[id].parent;
      if (parent !== null && shown.has(parent)) lines.push(`${boardNodeId(board, parent)} --> ${id}`);
    }
    for (const id of [anchor, ...subtree]) {
      lines.push(...linkEdges(id, board));
    }
  }
  if (overflow.length > 0) {
    lines.push(`%% OVERFLOW: ${overflow.join("; ")} — compress ${overflow.length > 1 ? "these cards" : "this card"}`);
  }
  return lines.join("\n");
}

function renderCard(board: Board, id: string): string {
  const card = board.cards[id];
  const characters = countCardCharacters(card);
  if (!isPopulatedCard(card)) {
    return ["flowchart TB",
      `%% Card ${id} is empty (${characters}/${CARD_TEXT_ALLOWANCE} chars). Parent of a card is fixed.`].join("\n");
  }
  const lines = ["flowchart TB",
    `%% Card ${id}: ${characters}/${CARD_TEXT_ALLOWANCE} chars. Parent of a card is fixed. Node text is the stored text verbatim.`];
  lines.push(`${BOARD_ROOT}["${BOARD_ROOT}"]`);
  let previous = BOARD_ROOT;
  for (const ancestorId of ancestorsOf(board, id).reverse()) {
    const ancestor = board.cards[ancestorId];
    const nodeId = boardNodeId(board, ancestorId);
    lines.push(`${nodeId}["${isPopulatedCard(ancestor) ? cardNodeText(ancestor) : ancestorId}"]`);
    lines.push(`${previous} --> ${nodeId}`);
    previous = nodeId;
  }
  const nodeId = boardNodeId(board, id);
  lines.push(`${nodeId}["${cardNodeText(card)}"]`, `${previous} --> ${nodeId}`);
  lines.push(...linkEdges(id, board));
  return lines.join("\n");
}

export function renderBoard(value: unknown, cardId?: string): BoardRenderResult {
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