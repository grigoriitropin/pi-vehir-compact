import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describeUsage } from "./measure.ts";
import { registerNoteReadTool } from "./note-read-tool.ts";
import { registerNoteUpdateTool } from "./note-update-tool.ts";
import { previousNote } from "./previous-note.ts";
import { requestNoteUpdate } from "./note-request.ts";
import { shouldTriggerNow } from "./trigger.ts";

export default function (pi: ExtensionAPI) {
  // After each model turn, show the current percentage in the footer status bar.
  pi.on("turn_end", (_event, ctx) => {
    ctx.ui.setStatus("vehir", describeUsage(ctx));

    const trigger = shouldTriggerNow(ctx);
    if (trigger) {
      ctx.ui.notify(`vehir trigger at ${trigger.point}%`, "info");
      requestNoteUpdate(pi, ctx);
    }
  });

  // Manual check: /vehir-compact prints the current numbers and the note it finds.
  pi.registerCommand("vehir-compact", {
    description: "vehir-compact",
    handler: async (_args, ctx) => {
      const note = previousNote(ctx);
      ctx.ui.notify(`${describeUsage(ctx)} - note: ${note === null ? "none" : `${note.length} chars`}`, "info");
    },
  });

  registerNoteReadTool(pi);
  registerNoteUpdateTool(pi);
}
