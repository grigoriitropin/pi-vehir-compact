// Apply one atomic batch to a detached board. Finalize hashes, relationships,
// and timestamps only after all operations. Session storage lives elsewhere.

import { BOARD_ROOT, NAME_PATTERN, createEmptyCard, isAnchor, referencesTo,
  type Board, type CardLink } from "./board.ts";
import { applyBoardLinkChange, finalizeBoardLinks, type BoardLinkChange } from "./board-links.ts";
import { validateBoard } from "./board-validation.ts";

export type CardTextField = "intention" | "why" | "completionCondition"
  | "finding" | "status" | "evidence" | "action" | "result" | "sources";

export type BoardTextChange = {
  field: CardTextField | "id"; oldText: string; newText: string;
};

type WithoutCardId<T> = T extends { cardId: string } ? Omit<T, "cardId"> : never;
export type BoardChange = {
  cardId: string;
  parent?: string;
  patches?: BoardTextChange[];
  links?: WithoutCardId<BoardLinkChange>[];
};

export type BoardStructureChanges = { createdIds: string[]; renames: Map<string, string> };

export type BoardChangeResult =
  | { ok: true; board: Board; changedCardIds: string[]; structure: BoardStructureChanges }
  | { ok: false; error: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function applyTextChange(
  candidate: Board, change: Record<string, unknown>, path: string, blockedBy?: string,
): { ok: true; cardId: string } | { ok: false; error: string } {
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
  const id = change.cardId as string;
  const card = candidate.cards[id] as unknown as Record<string, unknown>;
  const field = change.field;
  const fieldPath = `${path}.${id}.${String(field)}`;
  if (typeof field !== "string" || !["intention", "why", "completionCondition", "finding", "status", "evidence",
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

function applyRenames(
  board: Board, renames: Map<string, string>, changed: Set<string>, errors: string[],
): void {
  for (const [id] of renames) {
    for (const ref of new Set(referencesTo(board, id))) {
      if (!changed.has(ref)) errors.push(`changes: cannot rename ${id}: card ${ref} references it and is not updated in this batch`);
    }
  }
  if (errors.length) return;

  for (const card of Object.values(board.cards)) {
    if (card.parent !== null) card.parent = renames.get(card.parent) ?? card.parent;
    for (const link of card.links) link.targetId = renames.get(link.targetId) ?? link.targetId;
  }
  for (const [id, name] of renames) {
    const card = board.cards[id];
    delete board.cards[id];
    card.id = name;
    board.cards[name] = card;
    changed.delete(id);
    changed.add(name);
  }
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
  candidate.cards = Object.assign(Object.create(null), candidate.cards);
  const acknowledged = new Set<CardLink>();
  const changed = new Set<string>();
  const rejected = new Map<string, string>();
  const incompleteCards = new Set<string>();

  // Create the draft cards first so links can target cards from later groups.
  const creates = new Map<string, string>();
  for (const [i, group] of changes.entries()) {
    if (!isObject(group) || !Object.hasOwn(group, "parent")) continue;
    const { cardId, parent } = group;
    const path = `changes[${i}]`;
    if (typeof cardId !== "string" || cardId === BOARD_ROOT || !NAME_PATTERN.test(cardId)) {
      errors.push(`${path}.cardId: expected a new card name matching ${NAME_PATTERN.source}, excluding ${BOARD_ROOT}`);
    } else if (Object.hasOwn(candidate.cards, cardId)) {
      errors.push(`${path}.parent: ${cardId} already exists; parent is set only at creation`);
    } else if (typeof parent !== "string" || parent === "") {
      errors.push(`${path}.parent: must name an anchor or parent card`);
    } else {
      candidate.cards[cardId] = createEmptyCard(cardId, parent);
      creates.set(cardId, parent);
    }
  }

  const renames = new Map<string, string>();
  const renameTargets = new Set<string>();
  function collectRename(id: unknown, patch: Record<string, unknown>, path: string): void {
    const problems = Object.keys(patch).filter((key) => !["field", "oldText", "newText"].includes(key))
      .map((key) => `${path}.${key}: unknown field`);
    if (typeof id !== "string" || !Object.hasOwn(candidate.cards, id)) {
      problems.push(`${path}: rename requires an existing card ID`);
    } else if (isAnchor(id)) {
      problems.push(`${path}: an anchor cannot be renamed`);
    } else if (patch.oldText !== id) {
      problems.push(`${path}.oldText: must match the full card ID ${id}`);
    } else if (typeof patch.newText !== "string" || patch.newText === BOARD_ROOT || !NAME_PATTERN.test(patch.newText)) {
      problems.push(`${path}.newText: expected a card name matching ${NAME_PATTERN.source}, excluding ${BOARD_ROOT}`);
    } else if (renames.has(id) || renameTargets.has(patch.newText) || Object.hasOwn(candidate.cards, patch.newText)) {
      problems.push(`${path}.newText: card ${id} is renamed twice or name ${patch.newText} is already in use`);
    } else if (!problems.length) {
      renames.set(id, patch.newText);
      renameTargets.add(patch.newText);
      changed.add(id);
    }
    errors.push(...problems);
  }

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
        incompleteCards.add(change.cardId as string);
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
      if (!["cardId", "parent", "patches", "links"].includes(key)) errors.push(`${path}.${key}: unknown field`);
    }
    if (!Object.hasOwn(group, "cardId")) errors.push(`${path}.cardId: required field is missing`);
    else if (typeof group.cardId !== "string" || !Object.hasOwn(candidate.cards, group.cardId)) {
      errors.push(`${path}.cardId: unknown card; supply parent to create it`);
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
        if (section === "patches" && item.field === "id") {
          collectRename(group.cardId, item, itemPath);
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
      incompleteCards.add(group.cardId as string);
    }
  }

  // The final state of a card with rejected operations is unknown. Validate the
  // independently evaluated cards, without inventing errors from a partial
  // application of that card's operations. Every rejected operation is above.
  for (const id of incompleteCards) {
    const parent = creates.get(id);
    candidate.cards[id] = parent === undefined ? structuredClone(board.cards[id]) : createEmptyCard(id, parent);
  }
  if (renames.size) applyRenames(candidate, renames, changed, errors);
  const result = finalizeBoardLinks(board, candidate, acknowledged, renames);
  if (!result.ok) errors.push(result.error);
  if (errors.length) return invalid(errors.join("\n"));
  if (!result.ok) return result;
  for (const id of result.changedCardIds) changed.add(id);
  for (const id of changed) result.board.cards[id].updatedAt = now.toISOString();
  return {
    ok: true, board: result.board, changedCardIds: [...changed],
    structure: { createdIds: [...creates.keys()], renames },
  };
}