import { finalize, type LatestChoice } from "../commands/finalize.ts";
import { defineCommand, usageError } from "./command.ts";

const CHOICES: readonly LatestChoice[] = ["auto", "true", "false"];

export const finalizeCommand = defineCommand({
  name: "finalize",
  usage: "finalize",
  summary: "Create the tag and the GitHub release of a published plan",
  flags: {
    "no-verify-publish": {
      type: "boolean",
      description: "Do not check on the registry that it was published",
    },
    "make-latest": {
      type: "string",
      placeholder: "when",
      description: "Mark as latest: true, false, or auto if highest (default)",
    },
  },
  async run({ planDir, platform, log }, flags) {
    const wanted = flags["make-latest"] ?? "auto";
    const latest = CHOICES.find((choice) => choice === wanted);
    if (latest === undefined)
      throw usageError(
        `--make-latest must be auto, true or false, but is "${wanted}".`,
      );
    const verifyPublish = !flags["no-verify-publish"];
    const options = { planDir, platform, verifyPublish, latest, log };
    const result = await finalize(options);
    return {
      text: result.released ? result.release_url : undefined,
      json: result,
    };
  },
});
