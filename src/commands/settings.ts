import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import { openGit } from "../adapters/git.ts";
import {
  type PartialSettings,
  readFlagSetting,
  readSettings,
  type SettingKey,
  type Settings,
  withDefaults,
} from "../core/settings.ts";
import { printable } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";

export type { SettingKey, Settings };

/** A flag that sets the same thing as a key of the config file. */
export interface SettingFlag {
  /** As the user types it, such as `--tag-prefix`. */
  name: string;
  key: SettingKey;
  value: unknown;
}

export interface SettingsOptions {
  cwd: string;
  /** The file named by the user. It must exist, unlike the default one. */
  configFile: string | undefined;
  flags: SettingFlag[];
  log: Log;
}

const DEFAULT_FILE = "mergeship.toml";

/**
 * The folder that holds `mergeship.toml` and `package.json`. Without a repository it is `folder`
 * itself, because not every command needs a checkout.
 */
export async function projectRoot(folder: string): Promise<string> {
  return (await openGit(folder).root()) ?? folder;
}

/** Reads and checks all settings, including those the command does not use. */
export function loadSettings({
  cwd,
  configFile,
  flags,
  log,
}: SettingsOptions): Settings {
  const fromFile = loadFile(cwd, configFile, log);
  const fromFlags = flags.map(({ name, key, value }) => {
    const { settings, problems } = readFlagSetting(name, key, value);
    if (problems.length > 0) {
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: problems.join("\n"),
        next: `Correct ${name}, then run again.`,
      });
    }
    return settings;
  });
  return withDefaults(fromFile, ...fromFlags);
}

function loadFile(
  cwd: string,
  named: string | undefined,
  log: Log,
): PartialSettings {
  const path = named ?? join(cwd, DEFAULT_FILE);
  const refuse = (what: string, next = "Fix the file, then run again.") =>
    new MergeshipError({ exitCode: ExitCode.usage, what, next });

  const file = readDataFile(path, Bun.TOML.parse);
  switch (file.state) {
    case "missing":
      if (named !== undefined) {
        throw refuse(
          `The config file ${printable(path)} does not exist.`,
          "Correct the path given with --config, or leave out the flag.",
        );
      }
      log.debug("config file   none");
      return {};
    case "unreadable":
      throw refuse(
        `The config file ${printable(path)} cannot be read: ${printable(file.reason)}`,
        "Check that it is a file and that you may read it.",
      );
    case "invalid":
      throw refuse(
        `The config file ${printable(path)} is not valid TOML: ${printable(file.reason)}`,
      );
    case "ready": {
      const { settings, problems } = readSettings(Object(file.content));
      if (problems.length > 0) {
        throw refuse(
          [
            `The config file ${printable(path)} is not valid.`,
            ...problems,
          ].join("\n"),
        );
      }
      log.debug(`config file   ${printable(path)}`);
      return settings;
    }
  }
}
