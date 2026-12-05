// Relationship operations and invalidation on a detached board, without storage.

import { createHash } from "node:crypto";
import { type Board, type BoardCard, type CardLink } from "./board.ts";
import { validateBoard } from "./board-validation.ts";

export type BoardLinkChange =
  | { operation: "add_link"; cardId: string; targetId: string; description: string }
  | { operation: "patch_link"; cardId: string; targetId: string; oldText: string; newText: string }
  | { operation: "remove_link" | "relink"; cardId: string; targetId: string };

export type BoardLinkChangeResult =
  | { ok: true; board: Board; changedCardIds: string[] }
  | { ok: false; error: string };

// Hash authored content, not automatic metadata. Saved target hashes are read
// below to detect changes; outdated flags propagate them without recursive hashes.
export function hashCardContent(card: BoardCard): string {
  const content = [card.id, card.parent, card.intention, card.why, card.completionCondition,
    card.finding, card.status, card.evidence, card.action, card.result, card.sources,
    card.links.map((link) => [link.targetId, link.description])];
  return createHash("sha256").update(JSON.stringify(content)).digest("hex");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Mutates only a detached transaction candidate. No intermediate board validation:
// a later operation may fill required fields or clear an earlier relationship.
export function applyBoardLinkChange(
  candidate: Board,
  change: unknown,
  path: string,
  acknowledged: Set<CardLink>,
  blockedBy?: string,
): { ok: true; cardId: string } | { ok: false; error: string } {
  const errors: string[] = [];
  const invalid = (): { ok: false; error: string } => ({ ok: false, error: errors.join("\n") });
  if (!isObject(change)) return { ok: false, error: `${path}: must be an object` };
  let fields: string[];
  switch (change.operation) {
    case "add_link": fields = ["operation", "cardId", "targetId", "description"]; break;
    case "patch_link": fields = ["operation", "cardId", "targetId", "oldText", "newText"]; break;
    case "remove_link": case "relink": fields = ["operation", "cardId", "targetId"]; break;
    default: return { ok: false, error: `${path}.operation: must be add_link, patch_link, remove_link, or relink` };
  }
  for (const field of fields) {
    if (!Object.hasOwn(change, field)) errors.push(`${path}.${field}: required field is missing`);
  }
  for (const field of Object.keys(change)) {
    if (!fields.includes(field)) errors.push(`${path}.${field}: unknown field`);
  }
  const cardValid = typeof change.cardId === "string" && Object.hasOwn(candidate.cards, change.cardId);
  const targetValid = typeof change.targetId === "string" && Object.hasOwn(candidate.cards, change.targetId);
  if (Object.hasOwn(change, "cardId") && !cardValid) errors.push(`${path}.cardId: must reference an existing board card ID`);
  if (Object.hasOwn(change, "targetId") && !targetValid) errors.push(`${path}.targetId: must reference an existing board card ID`);
  if (change.operation === "add_link" && Object.hasOwn(change, "description")
    && (typeof change.description !== "string" || !change.description.trim())) {
    errors.push(`${path}.description: must be a non-empty string`);
  }
  if (change.operation === "patch_link") {
    if (Object.hasOwn(change, "oldText") && (typeof change.oldText !== "string" || change.oldText === "")) {
      errors.push(`${path}.oldText: must be a non-empty string`);
    }
    if (Object.hasOwn(change, "newText") && typeof change.newText !== "string") {
      errors.push(`${path}.newText: must be a string`);
    }
  }
  // Shape errors are all collected before accessing the selected relationship.
  if (!cardValid || !targetValid) return invalid();
  const id = change.cardId as string;
  const targetId = change.targetId as string;
  const links = candidate.cards[id].links;
  if (targetId === candidate.cards[id].parent) {
    errors.push(`${path}.${id}.targetId: relationship to parent ${targetId} already exists automatically and is fixed; it cannot be added, edited, removed, or relinked`);
    return invalid();
  }
  if (blockedBy !== undefined) {
    errors.push(`${path}.${id}.targetId: cannot evaluate relationship after rejected ${blockedBy}`);
    return invalid();
  }
  const index = links.findIndex((link) => link.targetId === targetId);
  if (change.operation === "add_link") {
    if (index !== -1) errors.push(`${path}.${id}.targetId: relationship to ${targetId} already exists`);
    if (errors.length) return invalid();
    const link: CardLink = {
      targetId, description: change.description as string, targetHash: "", outdated: false,
    };
    links.push(link);
    acknowledged.add(link);
  } else {
    if (index === -1) {
      errors.push(`${path}.${id}.targetId: relationship to ${targetId} does not exist`);
      return invalid();
    }
    const link = links[index];
    if (change.operation === "patch_link") {
      let start = -1;
      if (typeof change.oldText === "string" && change.oldText !== "") {
        start = link.description.indexOf(change.oldText);
        if (start === -1) errors.push(`${path}.${id}.description: oldText does not match`);
        else if (link.description.indexOf(change.oldText, start + 1) !== -1) {
          errors.push(`${path}.${id}.description: oldText matches more than once`);
        }
      }
      if (errors.length) return invalid();
      link.description = link.description.slice(0, start) + (change.newText as string)
        + link.description.slice(start + (change.oldText as string).length);
    } else {
      if (errors.length) return invalid();
      if (change.operation === "remove_link") {
        links.splice(index, 1);
        acknowledged.delete(link);
      } else acknowledged.add(link);
    }
  }
  return { ok: true, cardId: id };
}

// Capture final target hashes and propagate invalidation once per relationship.
// The previous board supplies the hash baseline even when a card was cleared.
export function finalizeBoardLinks(
  previous: Board,
  candidate: Board,
  acknowledged: Set<CardLink>,
  renames: ReadonlyMap<string, string>,
): BoardLinkChangeResult {
  const invalid = (error: string): BoardLinkChangeResult => ({ ok: false, error });
  const changed = new Set<string>();
  const contentChanged = new Set<string>();
  const previousIds = new Map(Array.from(renames, ([oldId, newId]) => [newId, oldId]));
  const candidateIds = Object.keys(candidate.cards);
  for (const id of candidateIds) {
    const hash = hashCardContent(candidate.cards[id]);
    const before = previous.cards[previousIds.get(id) ?? id];
    if (before && hash !== before.contentHash) contentChanged.add(id);
    candidate.cards[id].contentHash = hash;
  }
  for (const id of candidateIds) {
    for (const link of candidate.cards[id].links) {
      if (acknowledged.has(link)) {
        link.targetHash = candidate.cards[link.targetId].contentHash!;
        link.outdated = false;
      }
    }
  }

  const queue: string[] = [];
  const visited = new Set<CardLink>();
  function invalidate(id: string, link: CardLink): void {
    if (visited.has(link) || acknowledged.has(link)) return;
    visited.add(link);
    if (!link.outdated) changed.add(id);
    link.outdated = true;
    queue.push(id);
  }
  for (const id of candidateIds) {
    for (const link of candidate.cards[id].links) {
      if (link.targetHash !== candidate.cards[link.targetId].contentHash
        && (!link.outdated || contentChanged.has(link.targetId))) {
        invalidate(id, link);
      }
    }
  }
  // Only new invalidation events propagate. Already stale links stay stale,
  // but do not undo an explicit acknowledgement again on the next no-op batch.
  for (let i = 0; i < queue.length; i++) {
    for (const id of candidateIds) {
      for (const link of candidate.cards[id].links) {
        if (link.targetId === queue[i]) invalidate(id, link);
      }
    }
  }

  const result = validateBoard(candidate);
  if (!result.ok) return invalid(result.error);
  return { ok: true, board: result.board, changedCardIds: [...changed] };
}