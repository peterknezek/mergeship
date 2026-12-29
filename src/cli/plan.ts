import { plan } from "../commands/plan.ts";
import { defineCommand } from "./command.ts";

export const planCommand = defineCommand({
  name: "plan",
  usage: "plan",
  summary: "Decide the next version, and write the plan and the notes",
  flags: {
    "dry-run": {
      type: "boolean",
      description:
        "Only look: write no plan files, run no notes command, on any branch",
    },
    branch: {
      type: "string",
      placeholder: "name",
      description: "Release branch (default: the repository's default branch)",
      setting: "branch",
    },
    "tag-prefix": {
      type: "string",
      placeholder: "prefix",
      description: "Prefix of release tags (default: v)",
      setting: "tag_prefix",
    },
    "notes-command": {
      type: "string",
      placeholder: "cmd",
      description: "Command that writes the notes (default: none)",
      setting: "notes.command",
    },
    "notes-timeout": {
      type: "string",
      placeholder: "duration",
      description: "Longest run of that command, up to 30m (default: 5m)",
      setting: "notes.timeout",
    },
  },
  async run(context, flags) {
    const dryRun = flags["dry-run"] ?? false;
    const decision = await plan({ ...context, dryRun });
    return { text: decision.version, json: decision };
  },
});
