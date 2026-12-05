// Board data only. Tool operations, validation, storage, and rendering live elsewhere.
// Cards are addressed by unique names, not by fixed routes. Three fixed anchors
// (goals and intentions, findings and assumptions, actions and results) hang on
// the root VehirBoard; each anchor has exactly one child. Every other card has
// exactly one parent and at most four children.

export interface CardLink {
  targetId: string;
  description: string;
  // The target's content hash when this relationship was set or relinked.
  targetHash: string;
  // Sticky until this particular relationship is explicitly relinked.
  outdated: boolean;
}

export interface BoardCard {
  id: string;
  // The parent card's name. Null only for the three anchors.
  parent: string | null;
  intention: string;
  why: string;
  completionCondition: string;
  finding: string;
  // An empty slot has no classification; populated cards require a status.
  status: "fact" | "assumption" | null;
  evidence: string;
  action: string;
  result: string;
  sources: string;
  links: CardLink[];
  // Null until the card has been written. The agent never supplies these fields.
  updatedAt: string | null;
  contentHash: string | null;
}

export interface Board {
  version: 2;
  // Card name -> card. Names are unique; the board is keyed by name.
  cards: Record<string, BoardCard>;
}

// Fixed anchors: the three category roots. They are not cards and have no
// payload; they exist only to hang category trees on the board root.
export const ANCHORS = Object.freeze([
  "goals and intentions",
  "findings and assumptions",
  "actions and results",
] as const);

export type Anchor = typeof ANCHORS[number];

export function isAnchor(id: string): id is Anchor {
  return ANCHORS.some((anchor) => anchor === id);
}

export const BOARD_ROOT = "VehirBoard";

// Payload budgets, counted independently per card.
export const CARD_TEXT_ALLOWANCE = 500;
export const CARD_TEXT_LIMIT = 1000;
export const LINK_BUDGET = 250;
export const MAX_CHILDREN = 4;
export const MAX_CARDS_PER_CATEGORY = 10;

// Card names: ASCII letters, digits, underscore. No spaces, dots, or Cyrillic.
export const NAME_PATTERN = /^[A-Za-z0-9_]+$/;

export function createEmptyCard(id: string, parent: string): BoardCard {
  return {
    id, parent,
    intention: "", why: "", completionCondition: "",
    finding: "", status: null, evidence: "",
    action: "", result: "", sources: "",
    links: [], updatedAt: null, contentHash: null,
  };
}

export function createEmptyBoard(): Board {
  const cards = Object.fromEntries(ANCHORS.map((anchor) => [anchor, createEmptyCard(anchor, BOARD_ROOT)]));
  return { version: 2, cards };
}

// All card names on the board, anchors first.
export function cardIds(board: Board): string[] {
  return Object.keys(board.cards);
}

// Children of a card, in insertion order.
export function childrenOf(board: Board, id: string): string[] {
  return Object.values(board.cards).filter((card) => card.parent === id).map((card) => card.id);
}

// Ancestors of a card, nearest first. Empty for the root.
export function ancestorsOf(board: Board, id: string): string[] {
  const result: string[] = [];
  let current = board.cards[id]?.parent ?? null;
  while (current !== null && current !== BOARD_ROOT) {
    result.push(current);
    current = board.cards[current]?.parent ?? null;
  }
  return result;
}

// Every card name that references the given card (as parent or link target).
export function referencesTo(board: Board, id: string): string[] {
  const result: string[] = [];
  for (const card of Object.values(board.cards)) {
    if (card.parent === id) result.push(card.id);
    if (card.links.some((link) => link.targetId === id)) result.push(card.id);
  }
  return result;
}