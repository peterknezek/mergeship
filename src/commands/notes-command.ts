import { join } from "node:path";
import {
  createTempFolder,
  readStart,
  removeFolder,
  writeText,
} from "../adapters/files.ts";
import { runInShell } from "../adapters/shell.ts";
import { commandNotes } from "../core/command-notes.ts";
import { logLines } from "../core/log-lines.ts";
import type { Plan } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import type { Log } from "./log.ts";
import type { Platform } from "./platform.ts";
import type { Settings } from "./settings.ts";

export interface NotesCommandOptions {
  /** The repository root. */
  cwd: string;
  settings: Settings;
  platform: Platform;
  log: Log;
}

/**
 * Not passed on to the command. The registry tokens are only for the checks of plan. With the
 * others, a command could change the outputs of the step or the environment of the next ones.
 */
const WITHHELD = [
  "NPM_TOKEN",
  "NODE_AUTH_TOKEN",
  "GITHUB_OUTPUT",
  "GITHUB_ENV",
  "GITHUB_PATH",
  "GITHUB_STATE",
  "GITHUB_STEP_SUMMARY",
];

/**
 * The notes that the user's command writes for the plan. If there is no command, or anything goes
 * wrong with it, these are the default notes, because notes must never block a release.
 */
export async function notesFromCommand(
  plan: Plan,
  { cwd, settings, platform, log }: NotesCommandOptions,
): Promise<string> {
  const command = settings["notes.command"];
  if (command === undefined) return plan.default_notes;

  const useDefault = (why: string) => {
    log.warn(`${why} The default notes are used.`);
    return plan.default_notes;
  };
  let folder: string | undefined;
  const cleanUp = () => {
    if (folder !== undefined) removeQuietly(folder, log);
  };
  try {
    folder = createTempFolder();
    const input = join(folder, "plan.json");
    const output = join(folder, "notes.md");
    writeText(input, `${JSON.stringify(plan, null, 2)}\n`);
    writeText(output, "");

    log.info("notes         from the notes command");
    const timeout = settings["notes.timeout"];
    const result = await runInShell({
      command,
      cwd,
      timeout,
      env: {
        ...withoutWithheld(platform.environment),
        MERGESHIP_INPUT: input,
        MERGESHIP_OUTPUT: output,
        MERGESHIP_VERSION: plan.version,
        MERGESHIP_TAG: plan.tag,
        // Empty for the first release, in case the step has a variable of this name.
        MERGESHIP_PREVIOUS: plan.previous ?? "",
      },
      // The label keeps GitHub Actions from reading a command at the start of a line.
      openOutput: () =>
        logLines((lines) =>
          log.info(lines.map((line) => `notes command | ${line}`).join("\n")),
        ),
      onInterrupt: cleanUp,
    });
    if (result.state === "timeout")
      return useDefault(
        `The notes command was stopped, because it took longer than ${timeout / 1000} seconds.`,
      );
    if (result.state === "stopped")
      return useDefault(`The notes command was ended by ${result.signal}.`);
    if (result.exitCode !== 0)
      return useDefault(
        `The notes command failed with exit code ${result.exitCode}.`,
      );

    const maxBytes = settings["notes.max_bytes"];
    // One more byte shows that a file is too long.
    const written = readStart(output, maxBytes + 1);
    if (!written)
      return useDefault("The notes command left no file at MERGESHIP_OUTPUT.");
    if (written.length > maxBytes)
      return useDefault(
        `The notes from the notes command are longer than the allowed ${maxBytes} bytes.`,
      );
    const text = decode(written);
    if (text === undefined)
      return useDefault("The notes from the notes command are not UTF-8.");
    const checked = commandNotes(text, {
      authors: plan.commits.flatMap(({ author }) => author.login ?? []),
      maxBytes,
    });
    return "problem" in checked
      ? useDefault(`The notes from the notes command ${checked.problem}.`)
      : checked.notes;
  } catch (error) {
    return useDefault(
      `The notes command cannot be run: ${printable((error as Error).message)}`,
    );
  } finally {
    cleanUp();
  }
}

function withoutWithheld(
  environment: Platform["environment"],
): Platform["environment"] {
  return Object.fromEntries(
    Object.entries(environment).filter(
      // Windows ignores the case of the names.
      ([name]) => !WITHHELD.includes(name.toUpperCase()),
    ),
  );
}

function decode(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return undefined;
  }
}

function removeQuietly(folder: string, log: Log): void {
  try {
    removeFolder(folder);
  } catch (error) {
    log.debug(
      `The folder ${folder} cannot be removed: ${printable((error as Error).message)}`,
    );
  }
}
