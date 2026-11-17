// Validate a complete candidate board without changing it or writing to storage.

import { BOARD_CARD_IDS, type Board, type BoardCard } from "./board.ts";

export const CARD_CHARACTER_ALLOWANCE = 1000;
export const CARD_CHARACTER_LIMIT = 5000;

export type BoardValidationResult =
  | { ok: true; board: Board }
  | { ok: false; error: string };

const TEXT_FIELDS = {
  A: ["intention", "why", "completionCondition", "sources"],
  B: ["finding", "evidence", "sources"],
  C: ["action", "result", "sources"],
} as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldError(value: Record<string, unknown>, fields: readonly string[], path: string): string | null {
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) return `${path}.${field}: required field is missing`;
  }
  for (const field of Object.keys(value)) {
    if (!fields.includes(field)) return `${path}.${field}: unknown field`;
  }
  return null;
}

// Count Unicode code points, including whitespace and digits in authored text.
// Automatic IDs, timestamps, hashes, and rendering labels do not contribute.
export function countCardCharacters(card: BoardCard): number {
  let text: string[];
  switch (card.column) {
    case "A": text = [card.intention, card.why, card.completionCondition, card.sources]; break;
    case "B": text = [card.finding, card.status ?? "", card.evidence, card.sources]; break;
    case "C": text = [card.action, card.result, card.sources]; break;
  }
  text.push(...card.links.map((link) => link.description));
  return text.reduce((total, field) => total + Array.from(field).length, 0);
}

export function validateBoard(value: unknown): BoardValidationResult {
  const invalid = (error: string): BoardValidationResult => ({ ok: false, error });
  if (!isObject(value)) return invalid("board: must be an object");
  let error = fieldError(value, ["version", "cards"], "board");
  if (error) return invalid(error);
  if (value.version !== 1) return invalid("board.version: must be 1");
  if (!isObject(value.cards)) return invalid("board.cards: must be an object");
  error = fieldError(value.cards, BOARD_CARD_IDS, "board.cards");
  if (error) return invalid(error);

  for (const id of BOARD_CARD_IDS) {
    const path = `board.cards.${id}`;
    const card = value.cards[id];
    if (!isObject(card)) return invalid(`${path}: must be an object`);
    const column = id[0] as BoardCard["column"];
    const textFields = TEXT_FIELDS[column];
    const fields = ["id", "column", ...textFields, "links", "updatedAt", "contentHash"];
    if (column === "B") fields.push("status");
    error = fieldError(card, fields, path);
    if (error) return invalid(error);
    if (card.id !== id) return invalid(`${path}.id: must be ${id}`);
    if (card.column !== column) return invalid(`${path}.column: must be ${column}`);
    for (const field of textFields) {
      if (typeof card[field] !== "string") return invalid(`${path}.${field}: must be a string`);
    }
    if (column === "B" && card.status !== null && card.status !== "fact" && card.status !== "assumption") {
      return invalid(`${path}.status: must be fact, assumption, or null for an empty card`);
    }
    if (!Array.isArray(card.links)) return invalid(`${path}.links: must be an array`);
    for (let i = 0; i < card.links.length; i++) {
      const link = card.links[i];
      const linkPath = `${path}.links[${i}]`;
      if (!isObject(link)) return invalid(`${linkPath}: must be an object`);
      error = fieldError(link, ["targetId", "description", "targetHash", "outdated"], linkPath);
      if (error) return invalid(error);
      if (typeof link.targetId !== "string" || !Object.hasOwn(value.cards, link.targetId)) {
        return invalid(`${linkPath}.targetId: must reference an existing board card ID`);
      }
      if (typeof link.description !== "string" || !link.description.trim()) {
        return invalid(`${linkPath}.description: must be a non-empty string`);
      }
      // A stale target hash is valid: the renderer will flag the relationship.
      if (typeof link.targetHash !== "string" || !link.targetHash.trim()) {
        return invalid(`${linkPath}.targetHash: must be a non-empty string`);
      }
      if (typeof link.outdated !== "boolean") {
        return invalid(`${linkPath}.outdated: must be a boolean`);
      }
    }
    if (card.updatedAt !== null && (
      typeof card.updatedAt !== "string" || !Number.isFinite(Date.parse(card.updatedAt))
    )) {
      return invalid(`${path}.updatedAt: must be a date-time string or null`);
    }
    if (card.contentHash !== null && (
      typeof card.contentHash !== "string" || !card.contentHash.trim()
    )) {
      return invalid(`${path}.contentHash: must be a non-empty string or null`);
    }

    const empty = textFields.every((field) => card[field] === "") && card.links.length === 0
      && (column !== "B" || card.status === null);
    if (!empty) {
      for (const field of textFields) {
        if (!(card[field] as string).trim()) {
          return invalid(`${path}.${field}: must be non-empty on a populated card`);
        }
      }
      if (column === "B" && card.status === null) {
        return invalid(`${path}.status: must be fact or assumption on a populated card`);
      }
    }

    const characters = countCardCharacters(card as unknown as BoardCard);
    if (characters > CARD_CHARACTER_LIMIT) {
      return invalid(`${path}: payload has ${characters} characters; maximum is ${CARD_CHARACTER_LIMIT}`);
    }
  }

  return { ok: true, board: value as unknown as Board };
}
