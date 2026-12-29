import { afterAll } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** The compiled binary under test, or undefined to run from source. */
export const BINARY = process.env.MERGESHIP_BINARY
  ? resolve(process.env.MERGESHIP_BINARY)
  : undefined;
const COMMAND = BINARY
  ? [BINARY]
  : [process.execPath, resolve(import.meta.dir, "../../src/cli.ts")];

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

export function tempFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "mergeship-test-"));
  folders.push(folder);
  return folder;
}

/** The developer's own git settings and any surrounding git hook must not affect a test. */
function cleanEnv(): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  return {
    ...env,
    GIT_CONFIG_GLOBAL: join(tmpdir(), "mergeship-no-such-config"),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_AUTHOR_NAME: "Octo Cat",
    GIT_AUTHOR_EMAIL: "octocat@example.com",
    GIT_COMMITTER_NAME: "Octo Cat",
    GIT_COMMITTER_EMAIL: "octocat@example.com",
  };
}

export function git(cwd: string, args: string[], stdin = ""): string {
  const result = Bun.spawnSync(["git", ...args], {
    cwd,
    env: cleanEnv(),
    stdin: Buffer.from(stdin),
  });
  if (!result.success)
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.toString().trim();
}

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function mergeship(cwd: string, ...args: string[]): CliResult {
  return mergeshipWith({}, cwd, ...args);
}

/** Runs mergeship with extra environment variables. */
export function mergeshipWith(
  env: Record<string, string>,
  cwd: string,
  ...args: string[]
): CliResult {
  const result = Bun.spawnSync([...COMMAND, ...args], {
    cwd,
    env: { ...cleanEnv(), ...env },
  });
  return {
    exitCode: result.exitCode ?? -1,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

/** Runs mergeship in a pseudo-terminal and returns everything it shows. */
export async function mergeshipInTerminal(
  env: Record<string, string>,
  cwd: string,
  ...args: string[]
): Promise<string> {
  const decoder = new TextDecoder();
  let shown = "";
  const closed = Promise.withResolvers<void>();
  const child = Bun.spawn([process.execPath, CLI, ...args], {
    cwd,
    env: { ...cleanEnv(), ...env },
    terminal: {
      data(_, chunk) {
        shown += decoder.decode(chunk, { stream: true });
      },
      exit: () => closed.resolve(),
    },
  });
  await Promise.all([child.exited, closed.promise]);
  return shown;
}

/** Builds a real repository: `repo().commit("feat: a").tag("v1.0.0").commit("fix: b")`. */
export function repo() {
  const path = tempFolder();
  git(path, ["init", "--quiet", "--initial-branch=main"]);
  const builder = {
    path,
    git: (...args: string[]) => git(path, args),
    commit(message: string) {
      git(
        path,
        ["commit", "--quiet", "--allow-empty", "--cleanup=verbatim", "-F", "-"],
        message,
      );
      return builder;
    },
    tag(name: string) {
      git(path, ["tag", name]);
      return builder;
    },
    checkout(...args: string[]) {
      git(path, ["checkout", "--quiet", ...args]);
      return builder;
    },
    plan: (...args: string[]) => mergeship(path, "plan", "--dry-run", ...args),
  };
  return builder;
}

/** The content of every file in a folder, including `.git`. */
export function snapshot(folder: string): Record<string, string> {
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .sort()
    .filter((name) => statSync(join(folder, name)).isFile());
  return Object.fromEntries(
    files.map((name) => [
      name,
      Bun.hash(readFileSync(join(folder, name))).toString(),
    ]),
  );
}
