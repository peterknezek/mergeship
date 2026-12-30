import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { PackageManager } from "../../src/core/publisher.ts";
import {
  ID_REQUEST_TOKEN,
  type LocalServer,
  type Recorded,
} from "../server/server.ts";
import { cleanEnv, mergeshipAt, repo, tempFolder } from "./helpers.ts";

// The package managers are the real ones from the PATH. `cleanEnv` keeps them away from the
// developer's logins and from the network, which publish-isolation.test.ts proves.

export const NAME = "@octo/cat";
export const VERSION = "1.3.0";
export const TOKEN = "npm-token-of-a-test";

export const LOCKFILES: Record<PackageManager, string> = {
  npm: "package-lock.json",
  pnpm: "pnpm-lock.yaml",
  bun: "bun.lock",
};

/** The version that works without a network and with an empty home. Corepack's `pnpm` does not. */
function installed(tool: PackageManager): string | undefined {
  const program = Bun.which(tool);
  if (program === null) return undefined;
  try {
    const { stdout, success } = Bun.spawnSync([program, "--version"], {
      cwd: tempFolder(),
      env: cleanEnv(),
    });
    return success ? stdout.toString().trim() : undefined;
  } catch {
    return undefined;
  }
}

export const INSTALLED = {
  npm: installed("npm"),
  pnpm: installed("pnpm"),
  bun: installed("bun"),
};

/**
 * What to skip: a program that is too old for a test, and on a laptop also one that is not there.
 * In CI a missing program fails: .github/workflows/ci.yml installs them.
 */
export function isMissing(tool: PackageManager, atLeast = "0.0.0"): boolean {
  const version = INSTALLED[tool];
  if (version === undefined) return !process.env.CI;
  return Bun.semver.order(version, atLeast) < 0;
}

export type Files = Record<string, string | object>;

/** A project with one commit, ready to be published. */
export function project(
  manager: PackageManager | undefined = "npm",
  manifest: object = {},
  files: Files = {},
) {
  const made = repo();
  const all: Files = {
    "package.json": { name: NAME, version: "0.0.0-development", ...manifest },
    "index.js": "export default 1;\n",
    ...(manager && { [LOCKFILES[manager]]: "" }),
    ...files,
  };
  for (const [name, content] of Object.entries(all)) {
    const path = join(made.path, name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      typeof content === "string" ? content : JSON.stringify(content, null, 2),
    );
  }
  made.git("add", ".");
  made.commit("feat: a");
  return {
    ...made,
    read: (name: string) => readFileSync(join(made.path, name), "utf8"),
  };
}

type Env = Record<string, string | undefined>;

export const publishAt = (
  server: LocalServer,
  { path }: { path: string },
  flags: string[] = ["--version", VERSION],
  env: Env = { NPM_TOKEN: TOKEN },
) => mergeshipAt(server, path, ["publish", ...flags], env);

/** The environment of a job with `id-token: write`. */
export const trustedJob = (server: LocalServer): Env => ({
  GITHUB_ACTIONS: "true",
  ACTIONS_ID_TOKEN_REQUEST_URL: `${server.url}/id-token?api-version=2`,
  ACTIONS_ID_TOKEN_REQUEST_TOKEN: ID_REQUEST_TOKEN,
  GITHUB_REPOSITORY: "octo/cat",
  GITHUB_SERVER_URL: "https://github.com",
  GITHUB_SHA: "a".repeat(40),
});

/** Every request that could put something on the registry. */
export const uploads = (server: LocalServer): Recorded[] =>
  server.requests.filter(({ method }) => method === "PUT");

export interface Uploaded {
  name: string;
  access?: string;
  "dist-tags": Record<string, string>;
  versions: Record<string, Record<string, unknown>>;
  _attachments: Record<string, { data: string }>;
}

/** The files in the tarball of an upload. */
export async function packed(upload: Recorded | undefined) {
  const { _attachments: attachments } = Object(upload?.body) as Uploaded;
  const [attachment] = Object.values(attachments);
  const bytes = Buffer.from(attachment?.data ?? "", "base64");
  const files = await new Bun.Archive(bytes).files();
  return {
    names: [...files.keys()].sort(),
    manifest: JSON.parse(
      (await files.get("package/package.json")?.text()) ?? "null",
    ),
  };
}

/**
 * The strictest shell there is. As `sh` on Debian and Ubuntu, dash drops every variable whose name
 * it could not have set, such as `npm_config_//host/:_authToken`.
 */
const SHELL = existsSync("/bin/dash") ? "/bin/dash" : "/bin/sh";

/** Puts a shell script in front of the PATH, in place of a program. Not for Windows. */
function inPlaceOf(tool: PackageManager, script: string): Env {
  const file = join(tempFolder(), tool);
  writeFileSync(file, `#!${SHELL}\n${script}\n`);
  chmodSync(file, 0o755);
  return { PATH: `${dirname(file)}:${process.env.PATH}` };
}

/** A package manager that only knows its version. */
export const pretending = (tool: PackageManager, version: string): Env =>
  inPlaceOf(tool, `echo ${version}`);

/**
 * The real package manager, which also writes down its command lines. It starts through a script,
 * as a pnpm does that pnpm itself installed.
 */
export function watched(tool: PackageManager) {
  const log = join(tempFolder(), "arguments");
  const real = Bun.which(tool);
  const env = inPlaceOf(tool, `echo "$@" >> '${log}'\nexec '${real}' "$@"`);
  return { env, commandLines: () => readFileSync(log, "utf8") };
}
