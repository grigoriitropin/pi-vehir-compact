// Board data only. Tool operations, validation, storage, and rendering live elsewhere.

export type BoardColumn = "A" | "B" | "C";
export type CardNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
export type CardId = `${BoardColumn}${CardNumber}`;
export type FindingStatus = "fact" | "assumption";

export interface CardLink {
  targetId: CardId;
  description: string;
  // The target's content hash when this relationship was set or relinked.
  targetHash: string;
  // Sticky until this particular relationship is explicitly relinked.
  outdated: boolean;
}

interface CardMetadata {
  sources: string;
  links: CardLink[];
  // Null until the card has been written. The agent never supplies these fields.
  updatedAt: string | null;
  contentHash: string | null;
}

export interface IntentionCard extends CardMetadata {
  id: `A${CardNumber}`;
  column: "A";
  intention: string;
  why: string;
  completionCondition: string;
}

export interface FindingCard extends CardMetadata {
  id: `B${CardNumber}`;
  column: "B";
  finding: string;
  // An empty slot has no classification; populated cards require a status.
  status: FindingStatus | null;
  evidence: string;
}

export interface ActionCard extends CardMetadata {
  id: `C${CardNumber}`;
  column: "C";
  action: string;
  result: string;
}

export type BoardCard = IntentionCard | FindingCard | ActionCard;

export type BoardCards = {
  [Id in CardId]: Extract<BoardCard, { column: Id extends `A${CardNumber}` ? "A"
    : Id extends `B${CardNumber}` ? "B" : "C" }> & { id: Id };
};

export interface Board {
  version: 1;
  cards: BoardCards;
}

const COLUMNS = ["A", "B", "C"] as const;
const NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;
const PARENT_NUMBERS = {
  1: null,
  2: 1,
  3: 1,
  4: 1,
  5: 2,
  6: 2,
  7: 3,
  8: 3,
  9: 4,
  10: 4,
} as const;

export const BOARD_CARD_IDS: readonly CardId[] = Object.freeze(
  COLUMNS.flatMap((column) => NUMBERS.map((number): CardId => `${column}${number}`)),
);

// Structural parents are fixed, separate from the agent-editable relationships.
export const BOARD_PARENTS: Readonly<Record<CardId, CardId | null>> = Object.freeze(
  Object.fromEntries(COLUMNS.flatMap((column) => NUMBERS.map((number) => {
    const parent = PARENT_NUMBERS[number];
    return [`${column}${number}`, parent === null ? null : `${column}${parent}`];
  }))) as Record<CardId, CardId | null>,
);

export function createEmptyBoard(): Board {
  const cards: BoardCard[] = [];
  for (const number of NUMBERS) {
    cards.push({
      id: `A${number}`, column: "A",
      intention: "", why: "", completionCondition: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
    cards.push({
      id: `B${number}`, column: "B",
      finding: "", status: null, evidence: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
    cards.push({
      id: `C${number}`, column: "C",
      action: "", result: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
  }

  // All fixed IDs are constructed above, with fields matching their column.
  const byId = Object.fromEntries(cards.map((card) => [card.id, card])) as BoardCards;
  return { version: 1, cards: byId };
}
