import { ExitCode, MergeshipError } from "../commands/errors.ts";
import type { Log } from "../commands/log.ts";
import type { Platform } from "../commands/platform.ts";
import type { SettingKey, Settings } from "../commands/settings.ts";
import { printable } from "../core/text.ts";

export interface Flag {
  type: "string" | "boolean";
  short?: string;
  /** Name of the value in the help text, for a string flag. */
  placeholder?: string;
  description: string;
  /** The config key this flag overrides. It ends up in `settings`, already checked. */
  setting?: SettingKey;
}

export type Flags = Record<string, Flag>;

export type FlagValues<F extends Flags = Flags> = {
  [K in keyof F]?: F[K]["type"] extends "boolean" ? boolean : string;
};

/** What every command gets, whatever its own flags are. */
export interface Context {
  /** The repository root, or the given folder outside a repository. */
  cwd: string;
  settings: Settings;
  /** The folder of the plan files, relative to the current one. */
  planDir: string;
  platform: Platform;
  log: Log;
}

export interface Result {
  /** Printed to standard output in plain mode. Nothing is printed without it. */
  text?: string | undefined;
  /** Printed to standard output with --json. */
  json: object;
}

interface Definition<F extends Flags> {
  name: string;
  /** How to call the command, without `mergeship`. */
  usage: string;
  summary: string;
  flags: F;
  /** What the one argument is called in an error. A command without it takes no argument. */
  argument?: string;
  /** `argument` is empty for a command that takes none. */
  run(
    context: Context,
    flags: FlagValues<F>,
    argument: string,
  ): Promise<Result>;
}

export type Command = Definition<Flags>;

/** Gives `run` the types of the command's own flags. */
export function defineCommand<const F extends Flags>(
  command: Definition<F>,
): Command {
  return command as unknown as Command;
}

export function usageError(what: string): MergeshipError {
  return new MergeshipError({
    exitCode: ExitCode.usage,
    what: printable(what),
    next: "Run `mergeship help` to see the commands and flags.",
  });
}
