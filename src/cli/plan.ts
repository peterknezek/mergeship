import { plan } from "../commands/plan.ts";
import { defineCommand, usageError } from "./command.ts";

export const planCommand = defineCommand({
  name: "plan",
  usage: "plan --dry-run",
  summary: "Show the next version and how it was decided",
  flags: {
    "dry-run": {
      type: "boolean",
      description: "Write no plan files, on any branch (required for now)",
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
  },
  async run({ cwd, settings, platform, log }, flags) {
    const dryRun = flags["dry-run"] ?? false;
    const result = await plan({ cwd, settings, platform, dryRun, log });
    if (!dryRun) {
      throw usageError(
        "Writing plan files is not supported yet, so plan needs --dry-run.",
      );
    }
    return { text: result.version, json: result };
  },
});
