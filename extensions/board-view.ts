// Board details and interactive viewport for the /vehir-compact overlay.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { ANCHORS, type Board } from "./board.ts";
import { cardFieldPairs, descendantsOf, isPopulatedCard } from "./board-render.ts";

function indentText(text: string, indent: string): string {
  return text.split(/\r\n|\r|\n/).map((line) => line.replace(
    /[\x00-\x1f\x7f-\x9f]/g,
    (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  )).join(`\n${indent}`);
}

export function renderBoardDetails(board: Board): string {
  const lines = ["Cards and dependencies"];
  for (const anchor of ANCHORS) {
    const cards = [anchor, ...descendantsOf(board, anchor)]
      .map((id) => board.cards[id]).filter(isPopulatedCard);
    if (cards.length === 0) continue;

    lines.push("", anchor[0].toUpperCase() + anchor.slice(1));
    for (const card of cards) {
      lines.push("", card.id);
      for (const [field, value] of cardFieldPairs(card)) {
        if (!value.trim()) continue;
        const label = field === "completionCondition"
          ? "Completion condition" : field[0].toUpperCase() + field.slice(1);
        lines.push(`  ${label}: ${indentText(value, "    ")}`);
      }
      if (card.links.length === 0) continue;

      lines.push("  Links:");
      for (const link of card.links) {
        const outdated = link.outdated ? " [outdated]" : "";
        lines.push(`    → ${link.targetId}${outdated} — ${indentText(link.description, "      ")}`);
      }
    }
  }
  if (lines.length === 1) lines.push("", "No cards yet.");
  return lines.join("\n");
}

export async function showBoard(ctx: ExtensionContext, text: string, title: string): Promise<void> {
  if (ctx.mode !== "tui") throw new Error("The board viewer requires interactive TUI mode");
  const lines = text.split("\n");
  const contentWidth = lines.reduce((width, line) => Math.max(width, visibleWidth(line)), 0);

  await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
    let x = 0, y = 0, width = 1, height = 1;
    const clamp = () => {
      x = Math.max(0, Math.min(x, Math.max(0, contentWidth - width)));
      y = Math.max(0, Math.min(y, Math.max(0, lines.length - height)));
    };
    return {
      render(availableWidth: number): string[] {
        width = Math.max(1, availableWidth);
        height = Math.max(1, tui.terminal.rows - 4);
        clamp();
        const viewport = lines.slice(y, y + height)
          .map((line) => sliceByColumn(line, x, width, true));
        return [
          theme.fg("accent", truncateToWidth(title, width)),
          ...viewport,
          theme.fg("dim", truncateToWidth(
            `Esc close | Arrows pan | PgUp/PgDn | x ${x + 1}/${contentWidth}, y ${y + 1}/${lines.length}`,
            width,
          )),
        ];
      },
      handleInput(data: string): void {
        if (keybindings.matches(data, "tui.select.cancel") || matchesKey(data, Key.escape)) {
          done();
          return;
        }
        if (matchesKey(data, Key.left)) x -= 4;
        else if (matchesKey(data, Key.right)) x += 4;
        else if (keybindings.matches(data, "tui.select.up")) y--;
        else if (keybindings.matches(data, "tui.select.down")) y++;
        else if (matchesKey(data, Key.pageUp)) y -= height;
        else if (matchesKey(data, Key.pageDown)) y += height;
        else if (matchesKey(data, Key.home)) { x = 0; y = 0; }
        else if (matchesKey(data, Key.end)) { x = contentWidth; y = lines.length; }
        else return;
        clamp();
        tui.requestRender();
      },
      // No rendered-line cache: width, terminal height, and theme are read on render.
      invalidate(): void {},
    };
  }, { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 1 } });
}
