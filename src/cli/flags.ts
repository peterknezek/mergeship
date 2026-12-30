import { parseArgs } from "node:util";
import { type Flags, type FlagValues, usageError } from "./command.ts";

export const GLOBAL_FLAGS = {
  cwd: {
    type: "string",
    placeholder: "path",
    description: "Repository folder (default: current directory)",
  },
  config: {
    type: "string",
    placeholder: "path",
    description: "Config file (default: mergeship.toml, if there is one)",
  },
  "plan-dir": {
    type: "string",
    placeholder: "path",
    description: "Folder of the plan files (default: .mergeship)",
  },
  json: {
    type: "boolean",
    description: "Print the result as one JSON object",
  },
  quiet: { type: "boolean", description: "Show only warnings and errors" },
  verbose: {
    type: "boolean",
    description: "Show details, and a stack trace for an internal error",
  },
  "no-color": { type: "boolean", description: "Do not color the logs" },
  help: { type: "boolean", short: "h", description: "Show the help text" },
} as const satisfies Flags;

/** Flags that can stand without a command. */
export const ROOT_FLAGS = {
  ...GLOBAL_FLAGS,
  version: { type: "boolean", description: "Show the version of mergeship" },
} as const satisfies Flags;

export interface CommandLine {
  /** The first argument that is neither a flag nor the value of one. */
  command: string | undefined;
  /** Everything else, in order. */
  rest: string[];
}

/** Finds the command. Only global flags can stand in front of it. */
export function splitCommand(args: string[]): CommandLine {
  const { tokens } = parseArgs({
    args,
    options: ROOT_FLAGS,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  const found = tokens.find((token) => token.kind === "positional");
  if (!found) return { command: undefined, rest: args };
  // Without this, the value of a misplaced flag would be taken for the command.
  parseFlags(args.slice(0, found.index), ROOT_FLAGS);
  return { command: found.value, rest: args.toSpliced(found.index, 1) };
}

export function parseFlags<F extends Flags>(
  args: string[],
  flags: F,
): { values: FlagValues<F>; positionals: string[] } {
  try {
    const { values, positionals } = parseArgs({
      args,
      options: flags,
      allowPositionals: true,
    });
    return { values: values as FlagValues<F>, positionals };
  } catch (error) {
    const { message } = error as Error;
    const [, token] = /^Unknown option '(-[\w-]*token)'/i.exec(message) ?? [];
    throw usageError(
      token
        ? `${token} is not a flag. Tokens are read only from the environment, such as GITHUB_TOKEN or NPM_TOKEN.`
        : message.replace(/ To specify a positional argument[\s\S]*/, ""),
    );
  }
}

export function refuseExtra([extra]: string[]): void {
  if (extra !== undefined) throw usageError(`Unexpected argument: ${extra}`);
}
