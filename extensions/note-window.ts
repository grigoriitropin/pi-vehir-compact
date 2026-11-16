// Update window: from the note request until the note is stored.
// While open, every tool except the note tools is blocked.
// Tools stay registered (keeps the prompt cache), calls are cut at execution.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

// Sessions with an open update window.
const openWindows = new Set<string>();

function sessionIdOf(ctx: ExtensionContext): string {
  return ctx.sessionManager.getSessionId();
}

// Open the window when the update request is sent.
// One place for both paths: 30/60 triggers and the compact hook.
export function openNoteWindow(ctx: ExtensionContext): void {
  openWindows.add(sessionIdOf(ctx));
}

// Close the window when the new note text lands.
export function closeNoteWindow(ctx: ExtensionContext): void {
  openWindows.delete(sessionIdOf(ctx));
}

// True while the agent must update the note first.
export function isNoteWindowOpen(ctx: ExtensionContext): boolean {
  return openWindows.has(sessionIdOf(ctx));
}

export function registerToolGuard(pi: ExtensionAPI): void {
  pi.on("tool_call", async (event, ctx) => {
    if (!isNoteWindowOpen(ctx)) return;
    if (event.toolName === "note_read" || event.toolName === "note_update") return;
    return {
      block: true,
      reason: "Note is not updated yet: update it first with note_update, then continue.",
    };
  });
}
