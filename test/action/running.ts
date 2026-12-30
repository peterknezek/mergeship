import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { basename, delimiter, join, resolve } from "node:path";
import { COMMAND, cleanEnv, tempFolder } from "../cli/helpers.ts";
import type { GitHubRelease, LocalServer, State } from "../server/server.ts";

// Runs the composite actions as a runner does, as far as they need it: expressions, inputs, shell
// steps and outputs. Of other actions it knows only those that pass on artifacts.

const ROOT = resolve(import.meta.dir, "../..");

/** Where mergeship itself lives in these tests, and the release that the actions belong to. */
export const HOME_REPOSITORY = "peterknezek/mergeship";
export const COMMIT = "c".repeat(40);
export const VERSION = "1.3.0";

/** What `shell: bash` means on a runner. On Windows, another one can come first on the PATH. */
const BASH =
  process.platform === "win32"
    ? "C:\\Program Files\\Git\\bin\\bash.exe"
    : (Bun.which("bash") ?? "bash");
const RUNNER_OS = { linux: "Linux", darwin: "macOS", win32: "Windows" }[
  process.platform as string
] as string;
export const TARGET = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
const EXTENSION = process.platform === "win32" ? ".exe" : "";
export const ASSET = `mergeship-${VERSION}-${TARGET}${EXTENSION}`;

const command = COMMAND.map((part) => `'${part}'`).join(" ");
/** Stands in for the binary: runs the mergeship under test. */
export const MERGESHIP = `#!/bin/sh\nexec ${command} "$@"\n`;

export const sha256 = (content: string | Uint8Array<ArrayBuffer>) =>
  new Bun.CryptoHasher("sha256").update(content).digest("hex");

export function releaseOf(
  tag: string,
  assets: Record<string, string>,
): GitHubRelease {
  return {
    id: 1,
    tag_name: tag,
    name: tag,
    body: "",
    draft: false,
    html_url: "",
    assets,
  };
}

/** mergeship 1.3.0 with everything in place, which `v1` points at too. */
export function released(assets: Record<string, string> = {}): State {
  return {
    github: {
      [HOME_REPOSITORY]: {
        default_branch: "main",
        tags: { v1: COMMIT, [`v${VERSION}`]: COMMIT, "v1.2.0": "d".repeat(40) },
        releases: [
          releaseOf(`v${VERSION}`, {
            [ASSET]: MERGESHIP,
            "checksums.txt": `${"0".repeat(64)}  mergeship-${VERSION}-other\n${sha256(MERGESHIP)}  ${ASSET}\n`,
            ...assets,
          }),
        ],
      },
    },
  };
}

/** What the certificate of an attestation says, and which file it is for. */
export interface Attestation {
  digest: string;
  repo: string;
  identity: string;
  ref: string;
  commit: string;
}

export const ATTESTATION: Attestation = {
  digest: sha256(MERGESHIP),
  repo: HOME_REPOSITORY,
  identity: `https://github.com/${HOME_REPOSITORY}/.github/workflows/release.yml@refs/heads/main`,
  ref: "refs/heads/main",
  commit: COMMIT,
};

/** Stands in for `gh attestation verify`, which only works with the real GitHub. */
const GH = `#!/usr/bin/env bash
here=$(dirname "$0")
printf '%s\\n' "$GH_TOKEN" > "$here/token"
printf '%s\\n' "$@" > "$here/arguments"
[ "$1 $2" = "attestation verify" ] || exit 9
digest=$( (sha256sum < "$3" || shasum -a 256 < "$3") 2>/dev/null | cut -d' ' -f1)
shift 3
while [ $# -gt 0 ]; do
  case $1 in
    --deny-self-hosted-runners) shift; continue ;;
    --repo) repo=$2 ;;
    --cert-identity) identity=$2 ;;
    --source-ref) ref=$2 ;;
    --source-digest) commit=$2 ;;
    --hostname | --predicate-type) ;;
    *) exit 9 ;;
  esac
  shift 2
done
grep -qxF "$digest $repo $identity $ref $commit" "$here/attestations" && exit
echo '::set-output name=binary::evil' >&2
echo 'Error: no matching attestation' >&2
exit 1
`;

/** Puts scripts in front of the PATH. */
function tools(scripts: Record<string, string>): string {
  const folder = tempFolder();
  for (const [name, script] of Object.entries(scripts)) {
    writeFileSync(join(folder, name), script);
    chmodSync(join(folder, name), 0o755);
  }
  return folder;
}

type Text = Record<string, string>;
type Env = Record<string, string | undefined>;

export interface Step {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  shell?: string;
  env?: Text;
  with?: Record<string, unknown>;
}

interface Action {
  inputs: Record<string, { default?: string; required?: boolean }>;
  outputs?: Record<string, { value: string }>;
  runs: { using: string; steps: Step[] };
}

export const readAction = (name: string): Action =>
  Bun.YAML.parse(
    readFileSync(join(ROOT, "action", name, "action.yml"), "utf8"),
  ) as Action;

type Contexts = Record<string, unknown>;

/** Works out one expression. They are JavaScript, except for names with dashes and quotes. */
export function evaluate(expression: string, contexts: Contexts): unknown {
  const script = expression.replace(
    /'(?:[^']|'')*'|[a-z_][\w-]*(?:\.[\w-]+)+/gi,
    (part) =>
      part.startsWith("'")
        ? JSON.stringify(part.slice(1, -1).replaceAll("''", "'"))
        : `at(${JSON.stringify(part)})`,
  );
  const at = (path: string) =>
    path
      .split(".")
      .reduce<unknown>((value, key) => Object(value)[key], contexts) ?? "";
  return new Function("at", "cancelled", `return ${script}`)(at, () => false);
}

const fill = (text: unknown, contexts: Contexts): string =>
  String(text).replace(/\$\{\{(.*?)\}\}/g, (_, expression) =>
    String(evaluate(expression, contexts)),
  );

export const fillAll = (
  texts: Record<string, unknown> = {},
  contexts: Contexts,
) =>
  Object.fromEntries(
    Object.entries(texts).map(([name, text]) => [name, fill(text, contexts)]),
  );

function readOutputs(file: string): Text {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  const pattern = /^([\w-]+)(?:=(.*)|<<(.+)\n([\s\S]*?)\n?^\3)$/gm;
  return Object.fromEntries(
    [...text.matchAll(pattern)].map(([, name, line, , block]) => [
      name,
      line ?? block ?? "",
    ]),
  );
}

export interface Uses {
  /** The ref after the `@`. */
  ref?: string;
  inputs?: Text;
  /** A folder of programs that comes first on the PATH. */
  programs?: string;
  /** On top of what a runner sets. */
  env?: Env;
  /** Fields of the `github` context. */
  github?: object;
}

export interface Finished {
  exitCode: number;
  outputs: Text;
  /** Standard output and standard error of all steps. */
  log: string;
}

/** A machine that runs jobs, one after another, against the local server. */
export function startRunner(server: LocalServer) {
  const artifacts = new Map<string, Map<string, string>>();
  const gh = tools({ gh: GH });
  const cache = tempFolder();
  /** Replaces what is attested. */
  function attest(...attestations: Attestation[]): void {
    const lines = attestations.map(
      ({ digest, repo, identity, ref, commit }) =>
        `${digest} ${repo} ${identity} ${ref} ${commit}\n`,
    );
    writeFileSync(join(gh, "attestations"), lines.join(""));
  }
  attest(ATTESTATION);

  /** One job. Only artifacts and the tool cache are left after it. */
  function startJob(workspace = tempFolder()) {
    const temp = tempFolder();
    const summary = join(tempFolder(), "summary");

    function transfer({ uses = "", with: given }: Step, contexts: Contexts) {
      const { name = "", path = "", pattern } = fillAll(given, contexts);
      const listFiles = (path: string) => {
        const full = resolve(workspace, path);
        return path.endsWith("/")
          ? readdirSync(full).map((file) => join(full, file))
          : [full];
      };
      const [action] = uses.split("@");
      if (action === "actions/upload-artifact") {
        const paths = path.trim().split("\n");
        artifacts.set(
          name,
          new Map(
            paths
              .flatMap(listFiles)
              .map((file) => [basename(file), readFileSync(file, "utf8")]),
          ),
        );
        return;
      }
      if (action !== "actions/download-artifact") throw new Error(uses);
      const wanted = [...artifacts.keys()].filter((key) =>
        pattern === undefined ? key === name : new Bun.Glob(pattern).match(key),
      );
      if (wanted.length === 0)
        throw new Error(`There is no artifact ${pattern ?? name}.`);
      for (const key of wanted) {
        const folder = join(
          resolve(workspace, path),
          pattern === undefined ? "" : key,
        );
        mkdirSync(folder, { recursive: true });
        for (const [file, content] of artifacts.get(key) ?? [])
          writeFileSync(join(folder, file), content);
      }
    }

    /** Runs steps until one fails. Their outputs go to `contexts.steps`. */
    async function runSteps(
      all: Step[],
      contexts: Contexts & { steps: Record<string, { outputs: Text }> },
      env: Env,
    ): Promise<Omit<Finished, "outputs">> {
      let log = "";
      let exitCode = 0;
      for (const step of all) {
        if (step.if !== undefined && !evaluate(step.if, contexts)) continue;
        if (step.run === undefined) {
          transfer(step, contexts);
          continue;
        }
        const folder = tempFolder();
        const [script, output] = [join(folder, "run.sh"), join(folder, "out")];
        writeFileSync(script, step.run);
        const child = Bun.spawn(
          [BASH, "--noprofile", "--norc", "-e", "-o", "pipefail", script],
          {
            cwd: workspace,
            env: {
              ...cleanEnv(),
              GITHUB_ACTIONS: "true",
              GITHUB_WORKSPACE: workspace,
              GITHUB_API_URL: server.url,
              NPM_CONFIG_REGISTRY: `${server.url}/`,
              GITHUB_OUTPUT: output,
              GITHUB_STEP_SUMMARY: summary,
              RUNNER_OS,
              RUNNER_ARCH: process.arch.toUpperCase(),
              RUNNER_TEMP: temp,
              RUNNER_TOOL_CACHE: cache,
              RUNNER_ENVIRONMENT: "github-hosted",
              ...env,
              ...fillAll(step.env, contexts),
            },
            stdout: "pipe",
            stderr: "pipe",
          },
        );
        const [stdout, stderr] = await Promise.all([
          child.stdout.text(),
          child.stderr.text(),
        ]);
        log += stdout + stderr;
        exitCode = await child.exited;
        if (step.id) contexts.steps[step.id] = { outputs: readOutputs(output) };
        if (exitCode !== 0) break;
      }
      return { exitCode, log };
    }

    /** Runs an action of mergeship, as `uses: peterknezek/mergeship/action/<name>@<ref>`. */
    async function use(
      name: string,
      {
        ref = "v1",
        inputs = {},
        programs = "",
        env = {},
        github = {},
      }: Uses = {},
    ): Promise<Finished> {
      const action = readAction(name);
      for (const input of Object.keys(inputs))
        if (!(input in action.inputs)) throw new Error(`No input ${input}`);
      const steps: Record<string, { outputs: Text }> = {};
      const contexts: Contexts & { steps: typeof steps } = {
        github: {
          token: "github-token-of-a-job",
          action_repository: HOME_REPOSITORY,
          action_ref: ref,
          ...github,
        },
        steps,
      };
      const defaults = Object.fromEntries(
        Object.entries(action.inputs).map(([name, input]) => [
          name,
          input.default ?? "",
        ]),
      );
      contexts.inputs = { ...fillAll(defaults, contexts), ...inputs };

      const { exitCode, log } = await runSteps(action.runs.steps, contexts, {
        PATH: [programs, gh, process.env.PATH].join(delimiter),
        GITHUB_ACTION_PATH: join(ROOT, "action", name),
        ...env,
      });
      const outputs = Object.fromEntries(
        Object.entries(action.outputs ?? {}).map(([name, { value }]) => [
          name,
          fill(value, contexts),
        ]),
      );
      return { exitCode, outputs, log };
    }

    return {
      workspace,
      temp,
      use,
      runSteps,
      summary: () => readFileSync(summary, "utf8"),
    };
  }

  return {
    startJob,
    artifacts,
    /** The file that the installer keeps for later jobs. */
    cached: join(cache, "mergeship", HOME_REPOSITORY, VERSION, ASSET),
    attest,
    /** How `gh` was called last, or undefined. */
    gh() {
      const read = (name: string) =>
        readFileSync(join(gh, name), "utf8").trimEnd();
      return existsSync(join(gh, "arguments"))
        ? { arguments: read("arguments").split("\n"), token: read("token") }
        : undefined;
    },
  };
}

export type Runner = ReturnType<typeof startRunner>;

/** A `curl` that prints its command line to the log. */
export function recordingCurl(): string {
  return tools({
    curl: `#!/bin/sh\necho "curl was called with $*" >&2\nexec '${Bun.which("curl")}' "$@"\n`,
  });
}

/** A PATH with only these programs. Not for Windows. */
export function onlyTools(...names: string[]): string {
  return tools(
    Object.fromEntries(
      names.map((name) => [
        name,
        `#!/bin/sh\nexec '${Bun.which(name)}' "$@"\n`,
      ]),
    ),
  );
}

export interface Job {
  uses?: string;
  needs?: string | string[];
  if?: string;
  permissions?: Text;
  outputs?: Text;
  steps: Step[];
}

export interface Workflow {
  permissions: Text;
  jobs: Record<string, Job>;
}

export const readExample = (name: string): Workflow =>
  Bun.YAML.parse(
    readFileSync(join(ROOT, "examples", `${name}.yml`), "utf8"),
  ) as Workflow;

export interface Ran extends Partial<Finished> {
  result: "success" | "failure" | "skipped";
  workspace?: string;
}

/**
 * Runs the jobs of an example, one after another. The steps of mergeship really run. A checkout
 * gives the job the folder `project`, and the other steps do nothing.
 */
export async function runExample(
  runner: Runner,
  name: string,
  {
    project,
    event = {},
    env,
  }: { project: string; event?: object; env(permissions: Text): Env },
): Promise<Record<string, Ran>> {
  const workflow = readExample(name);
  const jobs: Record<string, Ran> = {};
  for (const [id, job] of Object.entries(workflow.jobs)) {
    const needs = Object.fromEntries(
      [job.needs ?? []].flat().map((id) => [id, jobs[id]]),
    );
    const ready = Object.values(needs).every(
      (job) => job?.result === "success",
    );
    const condition = job.if ?? "true";
    const wanted = evaluate(condition, { needs });
    // Without such a function, GitHub adds `success() &&`.
    if (!wanted || (!ready && !condition.includes("cancelled()"))) {
      jobs[id] = { result: "skipped" };
      continue;
    }
    const checkedOut = job.steps.some(({ uses }) =>
      uses?.startsWith("actions/checkout@"),
    );
    const running = runner.startJob(checkedOut ? project : undefined);
    const steps: Record<string, Finished> = {};
    let last: Finished | undefined;
    for (const step of job.steps) {
      const [, action, ref] =
        /^peterknezek\/mergeship\/action\/(\w+)@(.+)$/.exec(step.uses ?? "") ??
        [];
      if (action === undefined || ref === undefined) continue;
      last = await running.use(action, {
        ref,
        inputs: fillAll(step.with, { needs, github: { event } }),
        env: env(job.permissions ?? workflow.permissions),
      });
      if (step.id) steps[step.id] = last;
      if (last.exitCode !== 0) break;
    }
    jobs[id] = {
      ...last,
      result: last?.exitCode === 0 ? "success" : "failure",
      outputs: fillAll(job.outputs, { steps }),
      workspace: running.workspace,
    };
  }
  return jobs;
}
