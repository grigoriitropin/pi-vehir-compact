// Validate a complete candidate board without changing it or writing to storage.

import {
  ANCHORS, BOARD_ROOT, CARD_TEXT_ALLOWANCE, CARD_TEXT_LIMIT, LINK_BUDGET,
  MAX_CARDS_PER_CATEGORY, MAX_CHILDREN, NAME_PATTERN, isAnchor,
  type Board, type BoardCard,
} from "./board.ts";

export const CARD_CHARACTER_ALLOWANCE = CARD_TEXT_ALLOWANCE;
export const CARD_CHARACTER_LIMIT = CARD_TEXT_LIMIT;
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

// Fields whose text counts toward the card payload. Sources is authored but
// excluded from the count, matching the previous model.
const TEXT_FIELDS = [
  "intention", "why", "completionCondition",
  "finding", "evidence",
  "action", "result",
] as const;

const AUTHORED_TEXT_FIELDS = [...TEXT_FIELDS, "sources"] as const;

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

// Count Unicode code points of authored card text, excluding link descriptions.
// Automatic IDs, timestamps, hashes, and rendering labels do not contribute.
export function countCardCharacters(card: BoardCard): number {
  const text = TEXT_FIELDS.map((field) => card[field]);
  return text.reduce((total, field) => total + Array.from(field).length, 0);
}

// Sum of all outgoing link descriptions; a separate budget from card text.
export function countLinkCharacters(card: BoardCard): number {
  return card.links.reduce((total, link) => total + Array.from(link.description).length, 0);
}

function countCategories(cards: Record<string, unknown>, errors: string[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const name of Object.keys(cards)) {
    if (isAnchor(name)) continue;
    const visited = new Set([name]);
    let card = cards[name];
    while (isObject(card) && typeof card.parent === "string" && Object.hasOwn(cards, card.parent)) {
      const parent = card.parent;
      if (visited.has(parent)) {
        errors.push(`board.cards.${name}.parent: parent chain contains a cycle at ${parent}`);
        break;
      }
      if (isAnchor(parent)) {
        totals.set(parent, (totals.get(parent) ?? 0) + 1);
        break;
      }
      visited.add(parent);
      card = cards[parent];
    }
  }
  return totals;
}

export function validateBoard(value: unknown, { existing = false } = {}): BoardValidationResult {
  // Read boards saved under the previous limit so they can be shortened.
  const textLimit = existing ? PREVIOUS_CARD_CHARACTER_LIMIT : CARD_TEXT_LIMIT;
  const errors: string[] = [];
  const invalid = (): BoardValidationResult => ({ ok: false, error: errors.join("\n") });
  if (!isObject(value)) return { ok: false, error: "board: must be an object" };
  errors.push(...fieldErrors(value, ["version", "cards"], "board"));
  if (Object.hasOwn(value, "version") && value.version !== 2) errors.push("board.version: must be 2");
  if (!isObject(value.cards)) {
    if (Object.hasOwn(value, "cards")) errors.push("board.cards: must be an object");
    return invalid();
  }
  const cards = value.cards as Record<string, unknown>;
  const names = Object.keys(cards);

  // Anchors must exist and be the only cards parented to the root.
  for (const anchor of ANCHORS) {
    if (!Object.hasOwn(cards, anchor)) errors.push(`board.cards.${anchor}: missing anchor`);
  }
  for (const name of names) {
    if (cards[name] === undefined) continue;
    const card = cards[name];
    if (!isObject(card)) continue;
    if (card.parent === BOARD_ROOT && !isAnchor(name)) {
      errors.push(`board.cards.${name}.parent: only anchors may be parented to ${BOARD_ROOT}`);
    }
  }

  const childCount = new Map<string, number>();
  for (const name of names) {
    const card = cards[name];
    if (isObject(card) && typeof card.parent === "string") {
      childCount.set(card.parent, (childCount.get(card.parent) ?? 0) + 1);
    }
  }

  const seenLinks = new Set<string>();
  for (const name of names) {
    const path = `board.cards.${name}`;
    const card = cards[name];
    if (!isObject(card)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    const anchor = isAnchor(name);

    // Name format: anchors are fixed; cards must match NAME_PATTERN.
    if (!anchor && (name === BOARD_ROOT || !NAME_PATTERN.test(name))) {
      errors.push(`${path}: card name must match ${NAME_PATTERN.source} and cannot be ${BOARD_ROOT}`);
    }
    if (Object.hasOwn(card, "id") && card.id !== name) errors.push(`${path}.id: must be ${name}`);

    // Parent: anchors hang on the root; every other card names exactly one parent.
    if (anchor) {
      if (Object.hasOwn(card, "parent") && card.parent !== BOARD_ROOT) {
        errors.push(`${path}.parent: anchor parent must be ${BOARD_ROOT}`);
      }
    } else {
      if (!Object.hasOwn(card, "parent")) errors.push(`${path}.parent: required field is missing`);
      else if (typeof card.parent !== "string") errors.push(`${path}.parent: must be a string`);
      else if (!Object.hasOwn(cards, card.parent)) errors.push(`${path}.parent: must reference an existing board card ID`);
      else if (card.parent === name) errors.push(`${path}.parent: a card cannot be its own parent`);
    }

    // Child limit: at most MAX_CHILDREN per card.
    const children = childCount.get(name) ?? 0;
    const childLimit = anchor ? 1 : MAX_CHILDREN;
    if (children > childLimit) {
      errors.push(`${path}: has ${children} children; maximum is ${childLimit}`);
    }

    // Field shape and text rules.
    const fields = ["id", "parent", ...AUTHORED_TEXT_FIELDS, "status", "links", "updatedAt", "contentHash"];
    errors.push(...fieldErrors(card, fields, path));
    for (const field of AUTHORED_TEXT_FIELDS) {
      if (Object.hasOwn(card, field) && typeof card[field] !== "string") {
        errors.push(`${path}.${field}: must be a string`);
      }
    }
    if (Object.hasOwn(card, "status") && card.status !== null
      && card.status !== "fact" && card.status !== "assumption") {
      errors.push(`${path}.status: must be fact, assumption, or null`);
    }
    if (!existing) {
      for (const field of TEXT_FIELDS) {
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

    const textIsValid = AUTHORED_TEXT_FIELDS.every((field) => typeof card[field] === "string");
    const hasText = AUTHORED_TEXT_FIELDS.some((field) =>
      typeof card[field] === "string" && card[field].trim() !== "")
      || card.status === "fact" || card.status === "assumption";
    if (anchor && !existing && (hasText || (Array.isArray(card.links) && card.links.length > 0))) {
      errors.push(`${path}: an anchor cannot store card text or outgoing links`);
    }

    // Links.
    if (!Array.isArray(card.links)) {
      if (Object.hasOwn(card, "links")) errors.push(`${path}.links: must be an array`);
    } else {
      for (let i = 0; i < card.links.length; i++) {
        const link = card.links[i];
        const linkPath = `${path}.links[${i}]`;
        if (!isObject(link)) {
          errors.push(`${linkPath}: must be an object`);
          continue;
        }
        errors.push(...fieldErrors(link, ["targetId", "description", "targetHash", "outdated"], linkPath));
        if (Object.hasOwn(link, "targetId")) {
          if (typeof link.targetId !== "string" || !Object.hasOwn(cards, link.targetId)) {
            errors.push(`${linkPath}.targetId: must reference an existing board card ID`);
          } else {
            if (link.targetId === card.parent) {
              errors.push(`${linkPath}.targetId: relationship to parent ${link.targetId} is automatic and fixed; it must not be stored as an additional link`);
            } else if (!existing && textIsValid && !hasText) {
              errors.push(`${linkPath}: source card ${name} is empty`);
            }
            const key = JSON.stringify([name, link.targetId]);
            if (seenLinks.has(key)) errors.push(`${linkPath}.targetId: duplicate relationship to ${link.targetId}`);
            seenLinks.add(key);
          }
        }
        if (Object.hasOwn(link, "description") && (typeof link.description !== "string" || !link.description.trim())) {
          errors.push(`${linkPath}.description: must be a non-empty string`);
        }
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

    // Payload budgets, counted only on structurally readable cards.
    const readable = TEXT_FIELDS.every((field) => typeof card[field] === "string")
      && (card.status === null || card.status === "fact" || card.status === "assumption")
      && Array.isArray(card.links)
      && card.links.every((link) => isObject(link) && typeof link.description === "string");
    if (readable) {
      const typed = card as unknown as BoardCard;
      const textChars = countCardCharacters(typed);
      if (textChars > textLimit) {
        errors.push(`${path}: payload has ${textChars} characters; maximum is ${textLimit}`);
      }
      const linkChars = countLinkCharacters(typed);
      if (linkChars > LINK_BUDGET) {
        errors.push(`${path}: link descriptions have ${linkChars} characters; maximum is ${LINK_BUDGET}`);
      }
    }
  }

  // Category limit: at most MAX_CARDS_PER_CATEGORY cards under each anchor.
  for (const [anchor, count] of countCategories(cards, errors)) {
    if (count > MAX_CARDS_PER_CATEGORY) {
      errors.push(`board: category ${anchor} has ${count} cards; maximum is ${MAX_CARDS_PER_CATEGORY}`);
    }
  }

  return errors.length ? invalid() : { ok: true, board: value as unknown as Board };
}