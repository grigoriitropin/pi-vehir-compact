// Board data only. Tool operations, validation, storage, and rendering live elsewhere.

export type BoardColumn = "A" | "B" | "C";
type CardBranch = "a" | "b" | "c";
type CardLeaf = "a" | "b";
type CardSuffix = "" | `.${CardBranch}` | `.${CardBranch}.${CardLeaf}`;
export type CardId = `${BoardColumn}${CardSuffix}`;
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
  id: `A${CardSuffix}`;
  column: "A";
  intention: string;
  why: string;
  completionCondition: string;
}

export interface FindingCard extends CardMetadata {
  id: `B${CardSuffix}`;
  column: "B";
  finding: string;
  // An empty slot has no classification; populated cards require a status.
  status: FindingStatus | null;
  evidence: string;
}

export interface ActionCard extends CardMetadata {
  id: `C${CardSuffix}`;
  column: "C";
  action: string;
  result: string;
}

export type BoardCard = IntentionCard | FindingCard | ActionCard;

export type BoardCards = {
  [Id in CardId]: Extract<BoardCard, { column: Id extends `A${CardSuffix}` ? "A"
    : Id extends `B${CardSuffix}` ? "B" : "C" }> & { id: Id };
};

export interface Board {
  version: 1;
  cards: BoardCards;
}

const COLUMNS = ["A", "B", "C"] as const;
const SUFFIXES = ["", ".a", ".a.a", ".a.b", ".b", ".b.a", ".b.b", ".c", ".c.a", ".c.b"] as const;

export const BOARD_CARD_IDS: readonly CardId[] = Object.freeze(
  COLUMNS.flatMap((column) => SUFFIXES.map((suffix): CardId => `${column}${suffix}`)),
);

// Each address names its fixed ancestry; extra relationships remain editable.
export const BOARD_PARENTS: Readonly<Record<CardId, CardId | null>> = Object.freeze(
  Object.fromEntries(BOARD_CARD_IDS.map((id) => {
    const separator = id.lastIndexOf(".");
    return [id, separator === -1 ? null : id.slice(0, separator)];
  })) as Record<CardId, CardId | null>,
);

export function createEmptyBoard(): Board {
  const cards: BoardCard[] = [];
  for (const suffix of SUFFIXES) {
    cards.push({
      id: `A${suffix}`, column: "A",
      intention: "", why: "", completionCondition: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
    cards.push({
      id: `B${suffix}`, column: "B",
      finding: "", status: null, evidence: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
    cards.push({
      id: `C${suffix}`, column: "C",
      action: "", result: "",
      sources: "", links: [], updatedAt: null, contentHash: null,
    });
  }

  // All fixed IDs are constructed above, with fields matching their column.
  const byId = Object.fromEntries(cards.map((card) => [card.id, card])) as BoardCards;
  return { version: 1, cards: byId };
}
