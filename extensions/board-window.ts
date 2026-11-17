// Update window: from the board request until the board is stored.
// While open, every tool except the board tools is blocked.
// Tools stay registered (keeps the prompt cache), calls are cut at execution.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// Sessions with an open update window.
const openWindows = new Set<string>();

function sessionIdOf(ctx: ExtensionContext): string {
  return ctx.sessionManager.getSessionId();
}

// Open the window when the update request is sent.
// Shared by board update thresholds and both compaction paths.
export function openBoardWindow(ctx: ExtensionContext): void {
  openWindows.add(sessionIdOf(ctx));
}

// Close the window when the updated board is stored.
export function closeBoardWindow(ctx: ExtensionContext): void {
  openWindows.delete(sessionIdOf(ctx));
}

// True while the agent must update the board first.
export function isBoardWindowOpen(ctx: ExtensionContext): boolean {
  return openWindows.has(sessionIdOf(ctx));
}

export function registerToolGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (!isBoardWindowOpen(ctx)) return;
    if (event.toolName === "board_read" || event.toolName === "board_update") return;
    return {
      block: true,
      reason: "Board is not updated yet: update it first with board_update, then continue.",
    };
  });
}
