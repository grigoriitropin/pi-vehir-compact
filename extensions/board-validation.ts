// Validate a complete candidate board without changing it or writing to storage.

import { BOARD_CARD_IDS, BOARD_PARENTS, type Board, type BoardCard } from "./board.ts";

export const CARD_CHARACTER_ALLOWANCE = 500;
export const CARD_CHARACTER_LIMIT = 1000;
const PREVIOUS_CARD_CHARACTER_LIMIT = 5000;

// The mermaid board stores text verbatim inside quoted node labels and edge
// labels: double quotes would end the label and control characters would
// break single-line fields. Enforced on writes only, so boards stored before
// the rule stay readable; the next update must clean them up.
const FORBIDDEN_TEXT = /["\x00-\x1f\x7f]/;
const FORBIDDEN_TEXT_HINT = "forbidden characters — board text is single-line mermaid-safe text: no double quotes or control characters";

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

function fieldErrors(value: Record<string, unknown>, fields: readonly string[], path: string): string[] {
  const errors: string[] = [];
  for (const field of fields) {
    if (!Object.hasOwn(value, field)) errors.push(`${path}.${field}: required field is missing`);
  }
  for (const field of Object.keys(value)) {
    if (!fields.includes(field)) errors.push(`${path}.${field}: unknown field`);
  }
  return errors;
}

// Unknown means malformed text: report structural errors instead of inferring
// that missing or invalid fields are empty.
function hasEmptyText(value: unknown, column: BoardCard["column"]): boolean | undefined {
  if (!isObject(value)) return undefined;
  const fields = TEXT_FIELDS[column];
  if (!fields.every((field) => typeof value[field] === "string")) return undefined;
  if (column === "B" && value.status !== null && value.status !== "fact" && value.status !== "assumption") {
    return undefined;
  }
  return fields.every((field) => !(value[field] as string).trim())
    && (column !== "B" || value.status === null);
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

export function validateBoard(value: unknown, { existing = false } = {}): BoardValidationResult {
  // Read boards saved under the previous limit so they can be shortened.
  const characterLimit = existing ? PREVIOUS_CARD_CHARACTER_LIMIT : CARD_CHARACTER_LIMIT;
  const errors: string[] = [];
  const invalid = (): BoardValidationResult => ({ ok: false, error: errors.join("\n") });
  if (!isObject(value)) return { ok: false, error: "board: must be an object" };
  errors.push(...fieldErrors(value, ["version", "cards"], "board"));
  if (Object.hasOwn(value, "version") && value.version !== 1) errors.push("board.version: must be 1");
  if (!isObject(value.cards)) {
    if (Object.hasOwn(value, "cards")) errors.push("board.cards: must be an object");
    return invalid();
  }
  const cards = value.cards;
  errors.push(...fieldErrors(cards, BOARD_CARD_IDS, "board.cards"));

  for (const id of BOARD_CARD_IDS) {
    const path = `board.cards.${id}`;
    if (!Object.hasOwn(cards, id)) continue;
    const card = cards[id];
    if (!isObject(card)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    const column = id[0] as BoardCard["column"];
    const textFields = TEXT_FIELDS[column];
    const fields = ["id", "column", ...textFields, "links", "updatedAt", "contentHash"];
    if (column === "B") fields.push("status");
    errors.push(...fieldErrors(card, fields, path));
    if (Object.hasOwn(card, "id") && card.id !== id) errors.push(`${path}.id: must be ${id}`);
    if (Object.hasOwn(card, "column") && card.column !== column) errors.push(`${path}.column: must be ${column}`);
    for (const field of textFields) {
      if (Object.hasOwn(card, field) && typeof card[field] !== "string") {
        errors.push(`${path}.${field}: must be a string`);
      }
    }
    if (!existing) {
      for (const field of textFields) {
        if (typeof card[field] === "string" && FORBIDDEN_TEXT.test(card[field] as string)) {
          errors.push(`${path}.${field}: ${FORBIDDEN_TEXT_HINT}`);
        }
      }
      if (Array.isArray(card.links)) {
        for (let i = 0; i < card.links.length; i++) {
          const link = card.links[i];
          if (isObject(link) && typeof link.description === "string" && FORBIDDEN_TEXT.test(link.description)) {
            errors.push(`${path}.links[${i}].description: ${FORBIDDEN_TEXT_HINT}`);
          }
        }
      }
    }
    const statusValid = column !== "B" || card.status === null || card.status === "fact" || card.status === "assumption";
    if (!statusValid && Object.hasOwn(card, "status")) {
      errors.push(`${path}.status: must be fact, assumption, or null for an empty card`);
    }
    if (!Array.isArray(card.links)) {
      if (Object.hasOwn(card, "links")) errors.push(`${path}.links: must be an array`);
    } else {
      const targets = new Set<string>();
      for (let i = 0; i < card.links.length; i++) {
        const link = card.links[i];
        const linkPath = `${path}.links[${i}]`;
        if (!isObject(link)) {
          errors.push(`${linkPath}: must be an object`);
          continue;
        }
        errors.push(...fieldErrors(link, ["targetId", "description", "targetHash", "outdated"], linkPath));
        if (Object.hasOwn(link, "targetId")) {
          if (typeof link.targetId !== "string"
            || !BOARD_CARD_IDS.some((targetId) => targetId === link.targetId)
            || !Object.hasOwn(cards, link.targetId)) {
            errors.push(`${linkPath}.targetId: must reference an existing board card ID`);
          } else {
            if (link.targetId === BOARD_PARENTS[id]) {
              errors.push(`${linkPath}.targetId: relationship to parent ${link.targetId} is automatic and fixed; it must not be stored as an additional link`);
            } else {
              if (hasEmptyText(card, column) === true) errors.push(`${linkPath}: source card ${id} is empty`);
            }
            if (targets.has(link.targetId)) errors.push(`${linkPath}.targetId: duplicate relationship to ${link.targetId}`);
            targets.add(link.targetId);
          }
        }
        if (Object.hasOwn(link, "description") && (typeof link.description !== "string" || !link.description.trim())) {
          errors.push(`${linkPath}.description: must be a non-empty string`);
        }
        // A stale target hash is valid: the renderer will flag the relationship.
        if (Object.hasOwn(link, "targetHash") && (typeof link.targetHash !== "string" || !link.targetHash.trim())) {
          errors.push(`${linkPath}.targetHash: must be a non-empty string`);
        }
        if (Object.hasOwn(link, "outdated") && typeof link.outdated !== "boolean") {
          errors.push(`${linkPath}.outdated: must be a boolean`);
        }
      }
    }
    if (Object.hasOwn(card, "updatedAt") && card.updatedAt !== null && (
      typeof card.updatedAt !== "string" || !Number.isFinite(Date.parse(card.updatedAt))
    )) errors.push(`${path}.updatedAt: must be a date-time string or null`);
    if (Object.hasOwn(card, "contentHash") && card.contentHash !== null && (
      typeof card.contentHash !== "string" || !card.contentHash.trim()
    )) errors.push(`${path}.contentHash: must be a non-empty string or null`);

    const empty = textFields.every((field) => card[field] === "")
      && Array.isArray(card.links) && card.links.length === 0
      && (column !== "B" || card.status === null);
    if (!empty) {
      for (const field of textFields) {
        if (typeof card[field] === "string" && !card[field].trim()) {
          errors.push(`${path}.${field}: must be non-empty on a populated card`);
        }
      }
      if (column === "B" && card.status === null) errors.push(`${path}.status: must be fact or assumption on a populated card`);
    }

    // Count only structurally readable payloads; malformed fields have their
    // own errors and must not make validation throw or hide later cards.
    if (textFields.every((field) => typeof card[field] === "string") && statusValid
      && Array.isArray(card.links) && card.links.every((link) => isObject(link) && typeof link.description === "string")) {
      const characters = countCardCharacters({ ...card, column } as unknown as BoardCard);
      if (characters > characterLimit) {
        errors.push(`${path}: payload has ${characters} characters; maximum is ${characterLimit}`);
      }
    }
  }

  return errors.length ? invalid() : { ok: true, board: value as unknown as Board };
}
