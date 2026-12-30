import { afterAll } from "bun:test";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { LocalServer } from "../server/server.ts";
import { startStandalone } from "../server/standalone.ts";

/** The binary or the bundled file under test. Without one, the source runs. */
const PROGRAM = resolve(
  process.env.MERGESHIP_BINARY || resolve(import.meta.dir, "../../src/cli.ts"),
);
/** Whether it runs without Bun. */
export const COMPILED = !/\.[jt]s$/.test(PROGRAM);
export const COMMAND = COMPILED ? [PROGRAM] : [process.execPath, PROGRAM];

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

/**
 * GitHub and npm for every test that does not bring its own server: nothing is published. It has
 * its own process, because `mergeship` blocks this one. No hook stops it: Bun loads this file once
 * for all test files, so \`afterAll\` would run after the first of them.
 */
const nothingPublished = await startStandalone();

/** Settings that point mergeship at a server in place of the real GitHub and npm. */
function remotes(url: string): Record<string, string> {
  return { GITHUB_API_URL: url, NPM_CONFIG_REGISTRY: `${url}/` };
}

const SURROUNDINGS =
  /^(GIT|GITHUB|GH|ACTIONS|RUNNER|NPM|PNPM|BUN|COREPACK|NODE|SIGSTORE|XDG)_|^(CI|HTTPS?_PROXY|ALL_PROXY|NO_PROXY)$|_TOKEN$/i;

/** An empty home, so that no program finds a login or a setting of the developer. */
const HOME = mkdtempSync(join(tmpdir(), "mergeship-home-"));
process.on("exit", () => rmSync(HOME, { recursive: true, force: true }));

/** Maintenance in the background would change a repository while a test looks at its files. */
const GIT_CONFIG = join(HOME, "gitconfig-of-a-test");
writeFileSync(GIT_CONFIG, "[maintenance]\n\tauto = false\n[gc]\n\tauto = 0\n");

/**
 * The developer's own git settings, tokens, and any surrounding git hook or CI job must not affect
 * a test.
 */
export function cleanEnv(): Record<string, string | undefined> {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !SURROUNDINGS.test(name)),
  );
  return {
    ...env,
    ...remotes(nothingPublished.url),
    HOME,
    USERPROFILE: HOME,
    APPDATA: HOME,
    LOCALAPPDATA: HOME,
    // It is next to the installed npm, not in the home folder, and can hold a login too.
    NPM_CONFIG_GLOBALCONFIG: join(HOME, "no-such-npmrc"),
    // A request to any other address goes to a proxy that does not exist, so it fails.
    HTTP_PROXY: "http://127.0.0.1:1",
    HTTPS_PROXY: "http://127.0.0.1:1",
    NO_PROXY: "127.0.0.1",
    GIT_CONFIG_GLOBAL: GIT_CONFIG,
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

/** Runs mergeship against a server of this process, which must stay free to answer. */
export async function mergeshipAt(
  server: LocalServer,
  cwd: string,
  args: string[],
  env: Record<string, string | undefined> = {},
): Promise<CliResult> {
  const child = Bun.spawn([...COMMAND, ...args], {
    cwd,
    env: { ...cleanEnv(), ...remotes(server.url), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return { exitCode, stdout, stderr };
}

/** Starts mergeship and does not wait for it. */
export function startMergeship(
  env: Record<string, string>,
  cwd: string,
  ...args: string[]
) {
  return Bun.spawn([...COMMAND, ...args], {
    cwd,
    env: { ...cleanEnv(), ...env },
    stdio: ["ignore", "ignore", "ignore"],
  });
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
  const child = Bun.spawn([...COMMAND, ...args], {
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

/** The package that `repo()` holds. */
export const PACKAGE = "fixture";

/** Builds a real repository with a package.json: `repo().commit("feat: a").tag("v1.0.0").commit("fix: b")`. */
export function repo() {
  const path = tempFolder();
  git(path, ["init", "--quiet", "--initial-branch=main"]);
  writeFileSync(join(path, "package.json"), JSON.stringify({ name: PACKAGE }));
  const builder = {
    path,
    /** The planned SHA. */
    head: () => git(path, ["rev-parse", "HEAD"]),
    git: (...args: string[]) => git(path, args),
    commit(message: string) {
      git(
        path,
        ["commit", "--quiet", "--allow-empty", "--cleanup=verbatim", "-F", "-"],
        message,
      );
      return builder;
    },
    /** Adds many commits to main in one go, which is much faster than one by one. */
    commits(messages: string[]) {
      const existing = git(path, ["for-each-ref", "refs/heads/main"]) !== "";
      const parent = existing ? "from refs/heads/main^0\n" : "";
      const stream = messages.map(
        (message, i) =>
          `commit refs/heads/main\ncommitter Octo Cat <octocat@example.com> ${1700000000 + i} +0000\ndata ${Buffer.byteLength(message)}\n${message}\n${i === 0 ? parent : ""}`,
      );
      git(path, ["fast-import", "--quiet"], stream.join(""));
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
