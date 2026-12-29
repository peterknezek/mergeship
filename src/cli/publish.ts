import { publish } from "../commands/publish.ts";
import { defineCommand } from "./command.ts";

export const publishCommand = defineCommand({
  name: "publish",
  usage: "publish",
  summary: "Stamp the planned version and publish it, unless that is done",
  flags: {
    version: {
      type: "string",
      placeholder: "version",
      description: "Version to publish (default: from the plan)",
    },
    registry: {
      type: "string",
      placeholder: "kind",
      description: "npm, or none to publish nothing (default: npm)",
      setting: "publish.registry",
    },
    "package-manager": {
      type: "string",
      placeholder: "name",
      description: "bun, npm or pnpm (default: from the lockfile)",
      setting: "publish.package_manager",
    },
    access: {
      type: "string",
      placeholder: "level",
      description: "public or restricted (default: public)",
      setting: "publish.access",
    },
    "no-provenance": {
      type: "boolean",
      description: "Publish without provenance, also where it is possible",
    },
  },
  async run(context, flags) {
    const settings = {
      ...context.settings,
      ...(flags["no-provenance"] && { "publish.provenance": false }),
    };
    const result = await publish({
      ...context,
      settings,
      version: flags.version,
    });
    return { text: result.version, json: result };
  },
});
