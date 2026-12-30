import type { Command, Flags } from "./command.ts";
import { GLOBAL_FLAGS, ROOT_FLAGS } from "./flags.ts";

export function generalHelp(commands: readonly Command[]): string {
  return [
    "Usage:",
    ...rows([
      ...commands.map(({ usage, summary }) => row(usage, summary)),
      row("help [command]", "Show this text, or the flags of one command"),
      row("--version", ROOT_FLAGS.version.description),
    ]),
    "",
    "Flags for every command:",
    ...flagRows(GLOBAL_FLAGS),
  ].join("\n");
}

export function commandHelp({ usage, summary, flags }: Command): string {
  return [
    `Usage: mergeship ${usage}`,
    "",
    `${summary}.`,
    ...(Object.keys(flags).length > 0
      ? ["", "Flags:", ...flagRows(flags)]
      : []),
    "",
    "Flags for every command:",
    ...flagRows(GLOBAL_FLAGS),
  ].join("\n");
}

type Row = [left: string, right: string];

function row(usage: string, summary: string): Row {
  return [`mergeship ${usage}`, summary];
}

function flagRows(flags: Flags): string[] {
  return rows(
    Object.entries(flags).map(([name, { short, placeholder, description }]) => [
      `${short ? `-${short}, ` : ""}--${name}${placeholder ? ` <${placeholder}>` : ""}`,
      description,
    ]),
  );
}

function rows(entries: Row[]): string[] {
  return entries.map(([left, right]) => `  ${left.padEnd(27)}${right}`);
}
