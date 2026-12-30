import { join } from "node:path";
import { readDataFile } from "../adapters/data-file.ts";
import { writeText } from "../adapters/files.ts";
import { type Git, openGit } from "../adapters/git.ts";
import { isVersion, stampJson } from "../core/stamp.ts";
import { printable, reason } from "../core/text.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";

export interface Stamped {
  version: string;
  /** The commit that is checked out. */
  sha: string;
  /** The files that hold the version now, relative to the repository root. */
  files: string[];
}

export async function stamp({
  cwd,
  version,
  log,
}: {
  /** The repository root. */
  cwd: string;
  version: string;
  log: Log;
}): Promise<Stamped> {
  if (!isVersion(version))
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `"${printable(version)}" is not a full version, such as 1.3.0.`,
      next: "Pass the output `version` of plan.",
    });
  const sha = await checkedOut(openGit(cwd), cwd);
  return { version, sha, files: stampFiles(cwd, { version, sha }, log) };
}

/** The commit that is checked out. A shallow clone is enough. */
export async function checkedOut(git: Git, cwd: string): Promise<string> {
  const sha = await git.head();
  if (sha !== undefined) return sha;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: `There is no git commit in ${printable(cwd)}, so the version could not name its source.`,
    next: "Run in a checkout of the planned commit, or name its folder with --cwd.",
  });
}

/** Writes the version and its commit into the working copy, and never commits them. */
export function stampFiles(
  cwd: string,
  { version, sha }: { version: string; sha: string },
  log: Log,
): string[] {
  // Both are read before the first is written.
  const changes = [
    stamped(cwd, "package.json", { version, gitHead: sha }),
    stamped(cwd, "jsr.json", { version }),
  ].filter((change) => change !== undefined);
  if (changes[0]?.file !== "package.json")
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `There is no package.json in ${printable(cwd)}.`,
      next: "Name the folder of the package with --cwd.",
    });
  const written: string[] = [];
  for (const { file, text } of changes) {
    try {
      writeText(join(cwd, file), text);
    } catch (error) {
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: `${file} cannot be written: ${reason(error)}`,
        ...(written.length > 0 && {
          state: `Only ${written.join()} was changed, in the working copy.`,
        }),
        next: "Check that the file can be written, then run again.",
      });
    }
    written.push(file);
  }
  log.info(
    `stamped       ${version} and ${sha.slice(0, 7)} in ${written.join(" and ")}`,
  );
  return written;
}

function stamped(
  cwd: string,
  file: string,
  values: Record<string, string>,
): { file: string; text: string } | undefined {
  const path = join(cwd, file);
  let text = "";
  const read = readDataFile(path, (content) => {
    text = content;
    const parsed = JSON.parse(content);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
      throw new Error("it is not an object");
    return parsed;
  });
  if (read.state === "missing") return undefined;
  if (read.state !== "ready")
    throw new MergeshipError({
      exitCode: ExitCode.usage,
      what: `${printable(path)} cannot be stamped: ${printable(read.reason)}`,
      next: `Correct ${file}, then run again.`,
    });
  return { file, text: stampJson(text, values) };
}
