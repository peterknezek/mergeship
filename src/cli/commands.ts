import type { Command } from "./command.ts";
import { finalizeCommand } from "./finalize.ts";
import { planCommand } from "./plan.ts";
import { publishCommand } from "./publish.ts";
import { stampCommand } from "./stamp.ts";

/** Every command, in the order of the help text. A new command needs only a line here. */
export const COMMANDS: readonly Command[] = [
  planCommand,
  stampCommand,
  publishCommand,
  finalizeCommand,
];
