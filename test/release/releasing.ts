import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import {
  evaluate,
  fillAll,
  type Job,
  type Runner,
  sha256,
  type Workflow,
} from "../action/running.ts";
import { git, tempFolder } from "../cli/helpers.ts";
import { isMissing, trustedJob } from "../cli/publishing.ts";
import type { GitHubRelease, LocalServer } from "../server/server.ts";

// Runs the jobs of the workflows that release mergeship against the local server, with the real
// npm and gh. The jobs that compile are left out: their artifacts are put in place.

const ROOT = resolve(import.meta.dir, "../..");
export const REPOSITORY = "peterknezek/mergeship";
export const TARGETS = [
  "darwin-arm64",
  "darwin-x64",
  "linux-arm64",
  "linux-x64",
  "windows-x64",
];

/** The jobs run on Linux only. In CI a missing program fails. */
export const cannotRun =
  process.platform === "win32" ||
  isMissing("npm", "11.5.1") ||
  (!process.env.CI && (!Bun.which("gh") || !Bun.which("jq")));

export const readWorkflow = (name: string): Workflow & { on: object } =>
  Bun.YAML.parse(
    readFileSync(join(ROOT, ".github/workflows", `${name}.yml`), "utf8"),
  ) as Workflow & { on: object };

/** This project with one commit, as the maintainer makes it ready for its first release. */
export function mergeshipItself({ isPrivate = false } = {}) {
  const path = tempFolder();
  for (const name of ["src", "scripts", "package.json", "bun.lock"])
    cpSync(join(ROOT, name), join(path, name), { recursive: true });
  const file = join(path, "package.json");
  const { private: _, ...manifest } = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(
    file,
    `${JSON.stringify({ ...manifest, private: isPrivate, license: "ANY" }, null, 2)}\n`,
  );
  writeFileSync(join(path, "README.md"), "# mergeship\n");
  writeFileSync(join(path, "LICENSE"), "A license\n");
  writeFileSync(join(path, ".gitignore"), "dist/\n.mergeship/\n");
  git(path, ["init", "--quiet", "--initial-branch=main"]);
  git(path, ["add", "."]);
  git(path, ["commit", "--quiet", "-m", "feat: release mergeship"]);
  return { path, sha: git(path, ["rev-parse", "HEAD"]) };
}

/** Stands in for the artifacts of the build jobs. The content names the target. */
export function putBinaries(runner: Runner, version: string): void {
  for (const target of TARGETS) {
    const extension = target.startsWith("windows") ? ".exe" : "";
    const name = `mergeship-${version}-${target}${extension}`;
    const content = `binary for ${target}\n`;
    const files = { [name]: content };
    files["checksums.txt"] = `${sha256(content)}  ${name}\n`;
    runner.artifacts.set(`binary-${target}`, new Map(Object.entries(files)));
  }
}

export interface JobRun {
  exitCode: number;
  log: string;
  outputs: Record<string, string>;
}

/** Runs one job as GitHub would after `needs`. */
export async function runJob(
  server: LocalServer,
  runner: Runner,
  job: Job & { env?: Record<string, string> },
  {
    needs = {},
    workspace,
    sha = "",
  }: { needs?: object; workspace?: string; sha?: string } = {},
): Promise<JobRun> {
  const running = runner.startJob(workspace);
  const contexts = {
    github: { token: "github-token-of-a-job", ref: "refs/heads/main" },
    runner: { temp: running.temp },
    needs,
    steps: {},
  };
  const known = job.steps.filter(
    ({ uses = "", run = "" }) =>
      !/^(actions\/(checkout|attest)|oven-sh\/setup-bun)@/.test(uses) &&
      !run.includes("npm install"),
  );
  const { exitCode, log } = await running.runSteps(known, contexts, {
    // The runner gives the ID token only to a job that may have one.
    ...(job.permissions?.["id-token"] === "write" && trustedJob(server)),
    PATH: [dirname(process.execPath), process.env.PATH].join(delimiter),
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: sha,
    // gh sends its other token only to the real GitHub.
    GH_ENTERPRISE_TOKEN: "github-token-of-a-job",
    GH_CONFIG_DIR: tempFolder(),
    ...fillAll(job.env, contexts),
  });
  return { exitCode, log, outputs: fillAll(job.outputs, contexts) };
}

export const wants = (job: Job, contexts: object): boolean =>
  Boolean(evaluate(job.if ?? "true", { ...contexts }));

export const page = (
  tag: string,
  assets: Record<string, string>,
  id = 1,
): GitHubRelease => ({
  id,
  tag_name: tag,
  name: tag,
  body: "a",
  draft: false,
  html_url: "",
  assets,
});
