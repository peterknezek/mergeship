#!/usr/bin/env bun
import { statSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { version as ownVersion } from "../package.json";
import { ExitCode, MergeshipError } from "./commands/errors.ts";
import { plan } from "./commands/plan.ts";

const HELP = `Usage:
  mergeship plan --dry-run   Show the next version and how it was decided
  mergeship help             Show this text
  mergeship --version        Show the version of mergeship

Options:
  --cwd <path>               Repository folder (default: current directory)
  --tag-prefix <prefix>      Prefix of release tags (default: v)
  --verbose                  Show a stack trace for an internal error`;

function usageError(what: string): MergeshipError {
  return new MergeshipError({
    exitCode: ExitCode.usage,
    what,
    next: "Run `mergeship help` to see the commands and flags.",
  });
}

function parse(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        cwd: { type: "string", default: "." },
        "dry-run": { type: "boolean", default: false },
        "tag-prefix": { type: "string", default: "v" },
        verbose: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
        version: { type: "boolean", default: false },
      },
    });
  } catch (error) {
    throw usageError((error as Error).message);
  }
}

function existingFolder(path: string): string {
  const folder = resolve(path);
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw usageError(`The folder ${folder} given with --cwd does not exist.`);
  }
  return folder;
}

async function main(args: string[]): Promise<void> {
  const { values, positionals } = parse(args);
  const [command, extra] = positionals;

  if (command !== undefined && command !== "plan" && command !== "help") {
    throw usageError(`Unknown command: ${command}`);
  }
  if (extra !== undefined) throw usageError(`Unexpected argument: ${extra}`);
  if (values.version) return console.log(ownVersion);
  if (values.help || command === "help") return console.log(HELP);
  if (command === undefined) throw usageError("No command was given.");
  if (!values["dry-run"]) {
    throw usageError(
      "Writing plan files is not supported yet, so plan needs --dry-run.",
    );
  }

  const version = await plan({
    cwd: existingFolder(values.cwd),
    tagPrefix: values["tag-prefix"],
    log: (line) => console.error(line),
  });
  if (version) console.log(version);
}

function report(error: unknown, verbose: boolean): number {
  const problem =
    error instanceof MergeshipError
      ? error
      : new MergeshipError({
          exitCode: ExitCode.internal,
          what: `Unexpected error: ${error instanceof Error ? error.message : error}`,
          next: "This may be a bug in mergeship. Run again with --verbose and report the output.",
        });
  console.error(`error: ${problem.message.replaceAll("\n", "\n       ")}`);
  if (verbose && problem !== error)
    console.error(error instanceof Error ? error.stack : error);
  return problem.exitCode;
}

const args = process.argv.slice(2);
try {
  await main(args);
} catch (error) {
  process.exitCode = report(error, args.includes("--verbose"));
}
