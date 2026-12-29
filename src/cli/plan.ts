import { plan } from "../commands/plan.ts";
import {
  MERGE_METHODS,
  type MergeMethod,
  preview,
} from "../commands/preview.ts";
import { defineCommand, type FlagValues, usageError } from "./command.ts";

const PREVIEW_FLAGS = {
  "merge-method": {
    type: "string",
    placeholder: "method",
    description:
      "Preview a pull request merged by squash, merge or rebase (default: squash)",
  },
  "pr-title": {
    type: "string",
    placeholder: "title",
    description: "Preview a pull request: the title that a squash merge uses",
  },
} as const;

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
    ...PREVIEW_FLAGS,
  },
  async run(context, flags) {
    const dryRun = flags["dry-run"] ?? false;
    const pull = pullRequest(flags, dryRun);
    const decision = pull
      ? await preview({ ...context, ...pull })
      : await plan({ ...context, dryRun });
    return { text: decision.version, json: decision };
  },
});

/** The pull request to preview, if a flag asks for one. */
function pullRequest(
  flags: FlagValues<typeof PREVIEW_FLAGS>,
  dryRun: boolean,
): { method: MergeMethod; title: string } | undefined {
  const { "merge-method": named, "pr-title": title = "" } = flags;
  if (named === undefined && flags["pr-title"] === undefined) return undefined;
  if (!dryRun)
    throw usageError(
      "--merge-method and --pr-title only preview a pull request, so they need --dry-run.",
    );
  const method = MERGE_METHODS.find((method) => method === (named ?? "squash"));
  if (method === undefined)
    throw usageError("--merge-method must be squash, merge or rebase.");
  if (method === "squash" && title.trim() === "")
    throw usageError(
      "--pr-title is missing. A squash merge makes the title the commit.",
    );
  return { method, title };
}
