// Apply one atomic batch to a detached board. Finalize hashes, relationships,
// and timestamps only after all operations. Session storage lives elsewhere.

import { type Board, type CardId, type CardLink } from "./board.ts";
import { applyBoardLinkChange, finalizeBoardLinks, type BoardLinkChange } from "./board-links.ts";
import { validateBoard } from "./board-validation.ts";

export type CardTextField = "intention" | "why" | "completionCondition"
  | "finding" | "status" | "evidence" | "action" | "result" | "sources";

export type BoardTextChange = {
  field: CardTextField; oldText: string; newText: string;
};

type WithoutCardId<T> = T extends { cardId: CardId } ? Omit<T, "cardId"> : never;
export type BoardChange = {
  cardId: CardId;
  patches?: BoardTextChange[];
  links?: WithoutCardId<BoardLinkChange>[];
};

export type BoardChangeResult =
  | { ok: true; board: Board; changedCardIds: CardId[] }
  | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function applyTextChange(
  candidate: Board, change: Record<string, unknown>, path: string, blockedBy?: string,
): { ok: true; cardId: CardId } | { ok: false; error: string } {
  const errors: string[] = [];
  const invalid = (): { ok: false; error: string } => ({ ok: false, error: errors.join("\n") });
  const keys = ["operation", "cardId", "field", "oldText", "newText"];
  for (const key of keys) {
    if (!Object.hasOwn(change, key)) errors.push(`${path}.${key}: required field is missing`);
  }
  for (const key of Object.keys(change)) {
    if (!keys.includes(key)) errors.push(`${path}.${key}: unknown field`);
  }
  const cardValid = typeof change.cardId === "string" && Object.hasOwn(candidate.cards, change.cardId);
  if (Object.hasOwn(change, "cardId") && !cardValid) errors.push(`${path}.cardId: must reference an existing board card ID`);
  for (const key of ["oldText", "newText"]) {
    if (Object.hasOwn(change, key) && typeof change[key] !== "string") errors.push(`${path}.${key}: must be a string`);
  }
  if (!cardValid) return invalid();
  const id = change.cardId as CardId;
  const card = candidate.cards[id] as unknown as Record<string, unknown>;
  const field = change.field;
  const fieldPath = `${path}.${id}.${String(field)}`;
  if (typeof field !== "string" || !Object.hasOwn(card, field)
    || !["intention", "why", "completionCondition", "finding", "status", "evidence",
      "action", "result", "sources"].includes(field)) {
    if (Object.hasOwn(change, "field")) errors.push(`${fieldPath}: not an editable text field on this card`);
    return invalid();
  }
  if (blockedBy !== undefined) {
    errors.push(`${fieldPath}: cannot evaluate text after rejected ${blockedBy}`);
    return invalid();
  }
  // An unselected status is represented as empty text only for diff matching.
  const current = card[field] === null ? "" : card[field] as string;
  let start = 0;
  if (typeof change.oldText === "string") {
    if (change.oldText === "") {
      if (current !== "") errors.push(`${fieldPath}: empty oldText is allowed only for an empty field`);
    } else {
      start = current.indexOf(change.oldText);
      if (start === -1) errors.push(`${fieldPath}: oldText does not match`);
      else if (current.indexOf(change.oldText, start + 1) !== -1) {
        errors.push(`${fieldPath}: oldText matches more than once`);
      }
    }
  }
  if (errors.length) return invalid();
  const replacement = current.slice(0, start) + (change.newText as string)
    + current.slice(start + (change.oldText as string).length);
  card[field] = field === "status" && replacement === "" ? null : replacement;
  return { ok: true, cardId: id };
}

export function applyBoardChanges(
  board: Board, changes: unknown, now: Date = new Date(),
): BoardChangeResult {
  const invalid = (error: string): BoardChangeResult => ({ ok: false, error });
  const initial = validateBoard(board, { existing: true });
  if (!initial.ok) return invalid(`existing ${initial.error}`);
  if (!Array.isArray(changes) || changes.length === 0) {
    return invalid("changes: must be a non-empty array");
  }

  const errors: string[] = [];
  const clockValid = now instanceof Date && Number.isFinite(now.getTime());
  if (!clockValid) errors.push("updatedAt: automatic clock returned an invalid date");
  const candidate = structuredClone(board);
  const acknowledged = new Set<CardLink>();
  const changed = new Set<CardId>();
  const rejected = new Map<string, string>();
  const incompleteCards = new Set<CardId>();
  function evaluate(change: Record<string, unknown>, path: string, text: boolean, extraErrors: string[]): void {
    const selector = text ? change.field : change.targetId;
    const key = typeof change.cardId === "string" && typeof selector === "string"
      ? JSON.stringify([change.cardId, text ? "field" : "link", selector]) : undefined;
    const blockedBy = key === undefined ? undefined : rejected.get(key);
    const result = text ? applyTextChange(candidate, change, path, blockedBy)
      : applyBoardLinkChange(candidate, change, path, acknowledged, blockedBy);
    errors.push(...extraErrors);
    if (!result.ok) errors.push(result.error);
    if (!result.ok || extraErrors.length) {
      if (key !== undefined && !rejected.has(key)) rejected.set(key, path);
      if (typeof change.cardId === "string" && Object.hasOwn(candidate.cards, change.cardId)) {
        incompleteCards.add(change.cardId as CardId);
      }
    } else changed.add(result.cardId);
  }
  for (let i = 0; i < changes.length; i++) {
    const group = changes[i];
    const path = `changes[${i}]`;
    if (!isObject(group)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    const groupStart = errors.length;
    for (const key of Object.keys(group)) {
      if (!["cardId", "patches", "links"].includes(key)) errors.push(`${path}.${key}: unknown field`);
    }
    if (!Object.hasOwn(group, "cardId")) errors.push(`${path}.cardId: required field is missing`);
    else if (typeof group.cardId !== "string" || !Object.hasOwn(candidate.cards, group.cardId)) {
      errors.push(`${path}.cardId: must reference an existing board card ID`);
    }
    if (!Object.hasOwn(group, "patches") && !Object.hasOwn(group, "links")) {
      errors.push(`${path}: must contain patches, links, or both`);
    }
    for (const section of ["patches", "links"] as const) {
      if (!Object.hasOwn(group, section)) continue;
      const items = group[section];
      if (!Array.isArray(items) || items.length === 0) {
        errors.push(`${path}.${section}: must be a non-empty array`);
        continue;
      }
      for (let j = 0; j < items.length; j++) {
        const item = items[j];
        const itemPath = `${path}.${section}[${j}]`;
        if (!isObject(item)) {
          errors.push(`${itemPath}: must be an object`);
          continue;
        }
        // These selectors belong to the outer group or the patches section;
        // report attempts to override them instead of silently accepting them.
        const reserved = section === "patches" ? ["cardId", "operation"] : ["cardId"];
        const extraErrors = reserved.filter((key) => Object.hasOwn(item, key))
          .map((key) => `${itemPath}.${key}: unknown field`);
        evaluate({ ...item, ...(section === "patches" ? { operation: "patch" } : {}), cardId: group.cardId },
          itemPath, section === "patches", extraErrors);
      }
    }
    if (errors.length > groupStart && typeof group.cardId === "string" && Object.hasOwn(candidate.cards, group.cardId)) {
      incompleteCards.add(group.cardId as CardId);
    }
  }

  // The final state of a card with rejected operations is unknown. Validate the
  // independently evaluated cards, without inventing errors from a partial
  // application of that card's operations. Every rejected operation is above.
  for (const id of incompleteCards) Object.assign(candidate.cards, { [id]: structuredClone(board.cards[id]) });
  const result = finalizeBoardLinks(board, candidate, acknowledged);
  if (!result.ok) errors.push(result.error);
  if (errors.length) return invalid(errors.join("\n"));
  if (!result.ok) return result;
  for (const id of result.changedCardIds) changed.add(id);
  for (const id of changed) result.board.cards[id].updatedAt = now.toISOString();
  return { ok: true, board: result.board, changedCardIds: [...changed] };
}
