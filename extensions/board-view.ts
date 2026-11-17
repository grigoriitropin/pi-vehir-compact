// Interactive viewport over the same text board returned to the model.
// Pan instead of wrapping: every rendered row fits the terminal width.

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Key, matchesKey, sliceByColumn, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

export async function showBoard(ctx: ExtensionContext, text: string, title: string): Promise<void> {
  if (ctx.mode !== "tui") throw new Error("The board viewer requires interactive TUI mode");
  const lines = text.split("\n");
  const contentWidth = Math.max(...lines.map(visibleWidth));
  const headings = ["Goals and intentions", "Findings and assumptions", "Actions and results"];
  const headingLine = lines[1] ?? "";
  const centers = headings.map((heading) => {
    const start = headingLine.indexOf(heading);
    return start < 0 ? 0 : visibleWidth(headingLine.slice(0, start)) + Math.floor(visibleWidth(heading) / 2);
  });

  await ctx.ui.custom<void>((tui, theme, keybindings, done) => {
    let x = 0, y = 0, width = 1, height = 1;
    let focusColumn: number | null = 0;
    const clamp = () => {
      x = Math.max(0, Math.min(x, Math.max(0, contentWidth - width)));
      y = Math.max(0, Math.min(y, Math.max(0, lines.length - height)));
    };
    return {
      render(availableWidth: number): string[] {
        width = Math.max(1, availableWidth);
        height = Math.max(1, tui.terminal.rows - 4);
        if (focusColumn !== null) {
          x = centers[focusColumn] - Math.floor(width / 2);
          y = 0;
          focusColumn = null;
        }
        clamp();
        const viewport = lines.slice(y, y + height)
          .map((line) => sliceByColumn(line, x, width, true));
        return [
          theme.fg("accent", truncateToWidth(title, width)),
          ...viewport,
          theme.fg("dim", truncateToWidth(
            `Esc close | Arrows pan | PgUp/PgDn | 1/2/3 columns | x ${x + 1}/${contentWidth}, y ${y + 1}/${lines.length}`,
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
        else if (data === "1" || data === "2" || data === "3") focusColumn = Number(data) - 1;
        else return;
        clamp();
        tui.requestRender();
      },
      // No rendered-line cache: width, terminal height, and theme are read on render.
      invalidate(): void {},
    };
  }, { overlay: true, overlayOptions: { width: "100%", maxHeight: "100%", margin: 1 } });
}
