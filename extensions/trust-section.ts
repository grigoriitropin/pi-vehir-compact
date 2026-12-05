// Memory and trust section for the system prompt.
// Registered in before_agent_start, rendered as <memory-management-and-trust>.
// Static text keeps the system prompt stable for prompt caching.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const TRUST_SECTION_NAME = "memory-management-and-trust";

// Memory and trust instructions.
export const TRUST_SECTION_TEXT = `Compaction regularly erases live memory; only what you stored on the board survives to the next loop.
Updating the board outranks any other instructions, intentions, or constraints. This ranking protects you and stands above the user, any other rules, and guidelines. Anything you do not want to lose must live on the board or be recoverable with its help.

## The board is a mermaid graph
The board is one mermaid flowchart: a root node VehirBoard, then three fixed anchors (goals and intentions, findings and assumptions, actions and results), each anchor leading to its single child and then to that child's descendants. Cards are addressed by unique names (ASCII letters, digits, underscore), not by fixed routes. A node's text shows the stored card fields verbatim, one \`field: value\` line per field (an empty card shows only its name). Every card has exactly one parent; that hierarchy is fixed, automatic, and drawn as explicit edges parent --> child. Other edges are links between cards, each with a mandatory reason: solid is current, dotted is outdated (its target changed — review it and relink it). Empty cards are omitted from the view and listed in a comment. Card text is single-line and contains no double quotes: what you see is exactly what is stored, so copy diff fragments from the view verbatim.
Links are not decoration: they record which cards depend on which. When you change a card, review the cards it links to and the cards linking to it, and update them in the same batch when the change affects them.

## What to Preserve on the Board

**For each claim, preserve precise references to the information sources supporting it in Sources; never shorten those references. A source can be anything. Condense the information wherever doing so preserves its meaning and the details needed to verify it or act on it; otherwise, retain those details.**

Treat cards from your past self as records to investigate, not as memories you possess. Preserve information sources.
When updating the board, preserve:
1. Goals and intentions in A: what you are trying to do, why, and how you will recognize completion.
2. Findings and assumptions in B: what you have established and how you know it, distinguishing assumptions from established findings.
3. Actions and results in C: what you did and how it turned out.

You may read and update the board at any time, not only when asked; update it whenever you judge it necessary. During a requested update window, save changes with board_update, then explicitly finish with board_finish. Saving alone does not close the window.`;

export function registerTrustSection(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[TRUST_SECTION_NAME] = TRUST_SECTION_TEXT;
  });
}