import type { Log } from "../commands/log.ts";
import type { Result } from "./command.ts";

export type Environment = Record<string, string | undefined>;

export interface Output extends Log {
  result(result: Result): void;
  error(text: string): void;
}

const TOKEN_VARIABLES = [
  "GITHUB_TOKEN",
  "GH_TOKEN",
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "ACTIONS_ID_TOKEN_REQUEST_TOKEN",
];

/** Tokens of GitHub and npm, and ID tokens, which package managers print in some errors. */
const TOKEN_SHAPES =
  /\b(?:gh[a-z]_[\w.-]{20,}|github_pat_\w{20,}|npm_[a-zA-Z0-9]{20,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]*)/g;

/** No real token is shorter. Masking a value like "1" would spoil versions. */
const SHORTEST_TOKEN = 8;

/**
 * The only place that writes to standard output and standard error, so nothing gets around the
 * masking of tokens.
 */
export function openOutput(args: string[], env: Environment): Output {
  // Read before the arguments are parsed, because a parsing error is output too. A valid
  // command line cannot hold these words as the value of another flag.
  const json = args.includes("--json");
  const quiet = args.includes("--quiet");
  const verbose = args.includes("--verbose");
  const color =
    process.stderr.isTTY &&
    !args.includes("--no-color") &&
    !env.NO_COLOR &&
    !env.CI;

  const mask = masker(env);
  const paint = (code: number, text: string) =>
    color ? `\x1b[${code}m${text}\x1b[39m` : text;
  // Callers clean untrusted text themselves. This catches what they missed.
  const log = (text: string, label = "") =>
    // Not console.error, which colors text by itself in a terminal.
    process.stderr.write(
      `${label}${mask(text.replace(/[^\P{Cc}\n\t]/gu, ""))}\n`,
    );

  return {
    result({ text, json: object }) {
      const line = json ? JSON.stringify(object) : text;
      if (line !== undefined) process.stdout.write(`${mask(line)}\n`);
    },
    debug(text) {
      if (verbose) log(text);
    },
    info(text) {
      if (!quiet) log(text);
    },
    warn: (text) => log(text, `${paint(33, "warning:")} `),
    error: (text) => log(text, `${paint(31, "error:")} `),
  };
}

function masker(env: Environment): (text: string) => string {
  const tokens = TOKEN_VARIABLES.map((name) => env[name]?.trim() ?? "")
    .filter((token) => token.length >= SHORTEST_TOKEN)
    // A token that contains another one must go first.
    .sort((a, b) => b.length - a.length);
  return (text) =>
    tokens
      .reduce((masked, token) => masked.replaceAll(token, "***"), text)
      .replace(TOKEN_SHAPES, "***");
}
