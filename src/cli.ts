#!/usr/bin/env bun
import { realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { version as ownVersion } from "../package.json";
import {
  type Command,
  type FlagValues,
  type Result,
  usageError,
} from "./cli/command.ts";
import { COMMANDS } from "./cli/commands.ts";
import {
  GLOBAL_FLAGS,
  parseFlags,
  ROOT_FLAGS,
  refuseExtra,
  splitCommand,
} from "./cli/flags.ts";
import { commandHelp, generalHelp } from "./cli/help.ts";
import { type Output, openOutput } from "./cli/output.ts";
import { ExitCode, MergeshipError } from "./commands/errors.ts";
import type { Log } from "./commands/log.ts";
import { readPlatform } from "./commands/platform.ts";
import { loadSettings, projectRoot } from "./commands/settings.ts";
import { printable, reason } from "./core/text.ts";

async function main(args: string[], log: Log): Promise<Result> {
  if (args.includes("--quiet") && args.includes("--verbose"))
    throw usageError("--quiet and --verbose cannot be used together.");

  const { command, rest } = splitCommand(args);
  if (command === undefined) return withoutCommand(rest);
  if (command === "help") {
    const { positionals } = parseFlags(rest, GLOBAL_FLAGS);
    const [topic, ...extra] = positionals;
    refuseExtra(extra);
    return help(topic === undefined ? undefined : find(topic));
  }
  return run(find(command), rest, log);
}

function withoutCommand(args: string[]): Result {
  const { values } = parseFlags(args, ROOT_FLAGS);
  if (values.version)
    return { text: ownVersion, json: { version: ownVersion } };
  if (values.help) return help();
  throw usageError("No command was given.");
}

function help(command?: Command): Result {
  const text = command ? commandHelp(command) : generalHelp(COMMANDS);
  return { text, json: { help: text } };
}

function find(name: string): Command {
  const command = COMMANDS.find((command) => command.name === name);
  if (!command) throw usageError(`Unknown command: ${name}`);
  return command;
}

async function run(
  command: Command,
  args: string[],
  log: Log,
): Promise<Result> {
  const { values, positionals } = parseFlags(args, {
    ...command.flags,
    ...GLOBAL_FLAGS,
  });
  const {
    cwd: folder = ".",
    config,
    "plan-dir": planDir,
    help: wantsHelp,
  } = values as FlagValues<typeof GLOBAL_FLAGS>;
  const [argument = "", ...extra] =
    command.argument === undefined ? ["", ...positionals] : positionals;
  refuseExtra(extra);
  if (wantsHelp) return help(command);
  if (command.argument !== undefined && argument === "")
    throw usageError(`The ${command.argument} is missing.`);

  const cwd = await projectRoot(existingFolder(folder));
  const settings = loadSettings({
    cwd,
    configFile: config === undefined ? undefined : resolve(config),
    flags: settingFlags(command, values),
    log,
  });
  const platform = readPlatform(process.env);
  // As git names it: on Windows the current folder can have a short name, such as RUNNER~1.
  const here = realpathSync.native(".");
  return command.run(
    {
      cwd,
      settings,
      // Relative, because the outputs name these files, and a later step can run in a container
      // that has the folder somewhere else.
      planDir:
        relative(here, resolve(here, planDir ?? join(cwd, ".mergeship"))) ||
        ".",
      platform,
      log,
    },
    values,
    argument,
  );
}

function settingFlags({ flags }: Command, values: FlagValues) {
  return Object.entries(flags).flatMap(([name, { setting: key }]) => {
    const value = values[name];
    return key && value !== undefined
      ? [{ name: `--${name}`, key, value }]
      : [];
  });
}

function existingFolder(path: string): string {
  const folder = resolve(path);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw usageError(`The folder ${folder} given with --cwd does not exist.`);
  }
  return folder;
}

function report(error: unknown, output: Output): number {
  if (error instanceof MergeshipError) {
    output.error(indent(error.message));
    return error.exitCode;
  }
  const { message, exitCode } = new MergeshipError({
    exitCode: ExitCode.internal,
    what: `Unexpected error: ${reason(error)}`,
    // It can come after an upload or a tag.
    state:
      "It is not known whether anything was changed. The log above says what was done.",
    next: "This may be a bug in mergeship. Run again with --verbose and report the output.",
  });
  output.error(indent(message));
  if (error instanceof Error && error.stack)
    // No line starts with text from outside, because GitHub Actions could take it for a command.
    output.debug(
      error.stack.replace(/^.*$/gm, (line) => `stack | ${printable(line)}`),
    );
  return exitCode;
}

function indent(message: string): string {
  return message.replaceAll("\n", "\n       ");
}

const args = process.argv.slice(2);
const output = openOutput(args, process.env);
try {
  output.result(await main(args, output));
} catch (error) {
  process.exitCode = report(error, output);
}
