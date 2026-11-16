// Memory and trust section for the system prompt.
// Registered in before_agent_start, rendered as <memory-management-and-trust>.
// Static text keeps the prompt cache intact; replaced by the final wording later.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const TRUST_SECTION_NAME = "memory-management-and-trust";

// Placeholder until the final trust wording lands.
export const TRUST_SECTION_TEXT = `Compaction regularly erases live memory; only what you stored in the note survives to the next loop.`;

export function registerTrustSection(pi: ExtensionAPI): void {
  pi.on("before_agent_start", (event) => {
    event.systemPromptOptions.sections[TRUST_SECTION_NAME] = TRUST_SECTION_TEXT;
  });
}
