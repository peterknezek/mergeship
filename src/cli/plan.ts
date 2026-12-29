import { plan } from "../commands/plan.ts";
import { defineCommand, usageError } from "./command.ts";

export const planCommand = defineCommand({
  name: "plan",
  usage: "plan --dry-run",
  summary: "Show the next version and how it was decided",
  flags: {
    "dry-run": {
      type: "boolean",
      description: "Write no plan files (required for now)",
    },
    "tag-prefix": {
      type: "string",
      placeholder: "prefix",
      description: "Prefix of release tags (default: v)",
      setting: "tag_prefix",
    },
  },
  async run({ cwd, settings, log }, flags) {
    if (!flags["dry-run"]) {
      throw usageError(
        "Writing plan files is not supported yet, so plan needs --dry-run.",
      );
    }
    const result = await plan({ cwd, tagPrefix: settings.tag_prefix, log });
    return { text: result.version, json: result };
  },
});
