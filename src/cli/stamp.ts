import { stamp } from "../commands/stamp.ts";
import { defineCommand } from "./command.ts";

export const stampCommand = defineCommand({
  name: "stamp",
  usage: "stamp <version>",
  summary: "Set the version and the commit in package.json, without committing",
  argument: "version",
  flags: {},
  async run({ cwd, log }, _flags, version) {
    return { json: await stamp({ cwd, version, log }) };
  },
});
