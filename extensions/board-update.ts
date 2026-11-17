// Apply one atomic batch to a detached board. Finalize hashes, relationships,
// and timestamps only after all operations. Session storage lives elsewhere.

import { createEmptyBoard, type Board, type CardId, type CardLink } from "./board.ts";
import { applyBoardLinkChange, finalizeBoardLinks, type BoardLinkChange } from "./board-links.ts";
import { validateBoard } from "./board-validation.ts";

export type CardTextField = "intention" | "why" | "completionCondition"
  | "finding" | "status" | "evidence" | "action" | "result" | "sources";

export type BoardTextChange =
  | { operation: "patch"; cardId: CardId; field: CardTextField; oldText: string; newText: string }
  | { operation: "clear"; cardId: CardId };

export type BoardChange = BoardTextChange | BoardLinkChange;

export type BoardChangeResult =
  | { ok: true; board: Board; changedCardIds: CardId[] }
  | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function applyBoardChanges(
  board: Board, changes: unknown, now: Date = new Date(),
): BoardChangeResult {
  const invalid = (error: string): BoardChangeResult => ({ ok: false, error });
  const initial = validateBoard(board);
  if (!initial.ok) return invalid(`existing ${initial.error}`);
  if (!Array.isArray(changes) || changes.length === 0) {
    return invalid("changes: must be a non-empty array");
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    return invalid("updatedAt: automatic clock returned an invalid date");
  }
  const timestamp = now.toISOString();
  const candidate = structuredClone(board);
  const acknowledged = new Set<CardLink>();
  const empty = createEmptyBoard();
  const changed = new Set<CardId>();
  for (let i = 0; i < changes.length; i++) {
    const change = changes[i];
    const path = `changes[${i}]`;
    if (!isObject(change)) return invalid(`${path}: must be an object`);
    if (change.operation !== "patch" && change.operation !== "clear") {
      const result = applyBoardLinkChange(candidate, change, path, acknowledged);
      if (!result.ok) return invalid(result.error);
      changed.add(result.cardId);
      continue;
    }
    const keys = change.operation === "patch"
      ? ["operation", "cardId", "field", "oldText", "newText"]
      : ["operation", "cardId"];
    for (const key of keys) {
      if (!Object.hasOwn(change, key)) return invalid(`${path}.${key}: required field is missing`);
    }
    for (const key of Object.keys(change)) {
      if (!keys.includes(key)) return invalid(`${path}.${key}: unknown field`);
    }
    if (typeof change.cardId !== "string" || !Object.hasOwn(candidate.cards, change.cardId)) {
      return invalid(`${path}.cardId: must reference an existing board card ID`);
    }
    const id = change.cardId as CardId;
    if (change.operation === "clear") {
      // Retain the slot; incoming relationships on other cards are untouched.
      Object.assign(candidate.cards[id], empty.cards[id]);
      changed.add(id);
      continue;
    }

    const card = candidate.cards[id] as unknown as Record<string, unknown>;
    const field = change.field;
    const fieldPath = `${path}.${id}.${String(field)}`;
    if (typeof field !== "string" || !Object.hasOwn(card, field)
      || !["intention", "why", "completionCondition", "finding", "status", "evidence",
        "action", "result", "sources"].includes(field)) {
      return invalid(`${fieldPath}: not an editable text field on this card`);
    }
    if (typeof change.oldText !== "string" || typeof change.newText !== "string") {
      return invalid(`${fieldPath}: oldText and newText must be strings`);
    }
    // An unselected status is represented as empty text only for diff matching.
    const current = card[field] === null ? "" : card[field] as string;
    let replacement: string;
    if (change.oldText === "") {
      if (current !== "") {
        return invalid(`${fieldPath}: empty oldText is allowed only for an empty field`);
      }
      replacement = change.newText;
    } else {
      const start = current.indexOf(change.oldText);
      if (start === -1) return invalid(`${fieldPath}: oldText does not match`);
      // Advance one code unit to detect overlapping matches too.
      if (current.indexOf(change.oldText, start + 1) !== -1) {
        return invalid(`${fieldPath}: oldText matches more than once`);
      }
      replacement = current.slice(0, start) + change.newText + current.slice(start + change.oldText.length);
    }
    card[field] = field === "status" && replacement === "" ? null : replacement;
    changed.add(id);
  }

  // Hashes and relink snapshots use the final batch, not intermediate states.
  const result = finalizeBoardLinks(board, candidate, acknowledged);
  if (!result.ok) return invalid(result.error);
  for (const id of result.changedCardIds) changed.add(id);
  for (const id of changed) result.board.cards[id].updatedAt = timestamp;
  return { ok: true, board: result.board, changedCardIds: [...changed] };
}
