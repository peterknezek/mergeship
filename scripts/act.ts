#!/usr/bin/env bun
/**
 * Runs an example workflow on this machine, with act in Docker, to debug the actions:
 *
 *   bun scripts/act.ts [release|nothing|failed|heal|preview]
 *
 * It is a debugging aid, never an acceptance test: act knows no permissions, no concurrency and no
 * trusted publishing. What it can and cannot show is in docs/research/running-github-actions-locally.md.
 *
 * Nothing real can be reached with it, and it must stay so. Act would pass on the GitHub login of
 * the developer, so it gets an empty token and an empty home. The project is a throwaway repository
 * without a remote, and GitHub and npm are the local server of the tests.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { version } from "../package.json";
import { type State, startServer } from "../test/server/server.ts";

const ROOT = resolve(import.meta.dir, "..");
const IMAGE = "ghcr.io/catthehacker/ubuntu:act-latest";
const HOME_REPOSITORY = "peterknezek/mergeship";
const REPOSITORY = "mergeship-local/fixture";
const PACKAGE = "@mergeship-local/fixture";
const FAKE_TOKEN = "local-fake-token";

interface Scenario {
  workflow: "release" | "preview";
  /** The header of the commit on top of version 1.0.0, or the title of the pull request. */
  message: string;
  /** That commit is on the registry as 1.0.1, but it has no tag. */
  unfinalized?: boolean;
  fails?: boolean;
  /** How each job must end. */
  jobs: Record<string, "success" | "failure" | "skipped">;
  /** Method and path of every write, in this order. */
  writes: string[];
}

const TAG = `POST /repos/${REPOSITORY}/git/refs`;
const PAGE = `POST /repos/${REPOSITORY}/releases`;
const UPLOAD = `PUT /${PACKAGE}`;

const SCENARIOS: Record<string, Scenario> = {
  release: {
    workflow: "release",
    message: "feat: b",
    jobs: { plan: "success", publish: "success", finalize: "success" },
    writes: [UPLOAD, TAG, PAGE],
  },
  nothing: {
    workflow: "release",
    message: "docs: b",
    jobs: { plan: "success", publish: "skipped", finalize: "skipped" },
    writes: [],
  },
  failed: {
    workflow: "release",
    message: "fix: b",
    fails: true,
    jobs: { plan: "success", publish: "failure", finalize: "skipped" },
    writes: [UPLOAD],
  },
  heal: {
    workflow: "release",
    message: "fix: b",
    unfinalized: true,
    jobs: { plan: "success", publish: "skipped", finalize: "success" },
    writes: [TAG, PAGE],
  },
  preview: {
    workflow: "preview",
    message: "feat: b",
    jobs: { preview: "success" },
    writes: [`POST /repos/${REPOSITORY}/issues/7/comments`],
  },
};

interface Step {
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
  [key: string]: unknown;
}

function fail(message: string): never {
  console.error(`error: ${message}`);
  process.exit(2);
}

const name = process.argv[2] ?? "release";
const scenario =
  SCENARIOS[name] ??
  fail(
    `Unknown scenario: ${name}. Known: ${Object.keys(SCENARIOS).join(", ")}`,
  );
const act = Bun.which("act") ?? fail("act is missing: brew install act");

function run(command: string[], cwd: string, env = {}): string {
  const { success, stdout, stderr } = Bun.spawnSync(command, {
    cwd,
    env: { ...process.env, ...env },
  });
  if (!success) fail(`${command.join(" ")}: ${stderr}`);
  return stdout.toString().trim();
}

/** The steps of an example, changed only where act cannot run them. The rest stays as it is. */
function localSteps(steps: Step[]): Step[] {
  const refuse = {
    name: "Refuse to run with a real token",
    // biome-ignore lint/suspicious/noTemplateCurlyInString: an expression of GitHub Actions
    env: { T: "${{ github.token }}" },
    run: 'test -z "$T"',
  };
  return [
    refuse,
    ...steps.flatMap((step): Step[] => {
      const { uses = "", with: given = {} } = step;
      if (uses.startsWith("actions/checkout@")) {
        // Act copies the project for a checkout without `ref`, and clones from GitHub for others.
        const { ref, ...others } = given;
        const checkout = { ...step, with: others };
        if (ref === undefined) return [checkout];
        const run = 'git checkout --quiet --detach "$SHA"';
        return [checkout, { run, env: { SHA: ref } }];
      }
      if (!uses.startsWith(`${HOME_REPOSITORY}/`)) return []; // The user's own build.
      const token = uses.includes("/publish@")
        ? { token: FAKE_TOKEN, provenance: false }
        : { "github-token": FAKE_TOKEN };
      return [{ ...step, with: { ...given, ...token } }];
    }),
  ];
}

const work = mkdtempSync(join(tmpdir(), "mergeship-act-"));
const [project, mergeship, home, artifacts] = [
  "project",
  "mergeship",
  "home",
  "artifacts",
].map((folder) => {
  const path = join(work, folder);
  mkdirSync(path);
  return path;
}) as [string, string, string, string];

const server = startServer();
let finished = false;
try {
  // The actions of this working copy. Act 0.2.99 cannot talk to the newer artifact actions.
  cpSync(join(ROOT, "action"), join(mergeship, "action"), { recursive: true });
  for (const action of ["plan", "publish", "finalize"]) {
    const file = join(mergeship, "action", action, "action.yml");
    const text = readFileSync(file, "utf8");
    writeFileSync(
      file,
      text.replace(/(actions\/(?:up|down)load-artifact)@.*/g, "$1@v4"),
    );
  }

  // The project: version 1.0.0 is released, with one commit on top.
  const { workflow, message } = scenario;
  const git = (...args: string[]) =>
    run(["git", ...args], project, {
      GIT_CONFIG_GLOBAL: join(work, "no-such-config"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Octo Cat",
      GIT_AUTHOR_EMAIL: "octocat@example.com",
      GIT_COMMITTER_NAME: "Octo Cat",
      GIT_COMMITTER_EMAIL: "octocat@example.com",
    });
  const example = Bun.YAML.parse(
    readFileSync(join(ROOT, "examples", `${workflow}.yml`), "utf8"),
  ) as { jobs: Record<string, { steps: Step[] }> };
  for (const job of Object.values(example.jobs))
    job.steps = localSteps(job.steps);
  const manifest = { name: PACKAGE, version: "0.0.0-development" };
  mkdirSync(join(project, ".github/workflows"), { recursive: true });
  const files = {
    // JSON is YAML too.
    ".github/workflows/local.yml": JSON.stringify(example, null, 2),
    "package.json": JSON.stringify(manifest),
    "package-lock.json": JSON.stringify({ ...manifest, lockfileVersion: 3 }),
    "index.js": "export default 1;\n",
  };
  for (const [file, content] of Object.entries(files))
    writeFileSync(join(project, file), content);
  git("init", "--quiet", "-b", "main");
  git("add", ".");
  git("commit", "--quiet", "-m", "feat: a");
  git("tag", "v1.0.0");
  const first = git("rev-parse", "HEAD");
  if (workflow === "preview") {
    git("update-ref", "refs/remotes/origin/main", first);
    git("checkout", "--quiet", "-b", "topic");
  }
  git("commit", "--quiet", "--allow-empty", "-m", message);
  const sha = git("rev-parse", "HEAD");
  if (workflow === "preview") {
    // The merge commit that GitHub makes to test a pull request.
    git("checkout", "--quiet", "main");
    git("merge", "--quiet", "--no-ff", "-m", "Merge topic", "topic");
  }

  // A version of its own for every run, because act keeps the tool cache of the runner.
  const release = `1.0.${Math.floor(Date.now() / 1000)}`;
  const arch = process.arch === "arm64" ? "arm64" : "x64";
  run(
    [process.execPath, "scripts/build.ts", `linux-${arch}`, "--only=fallback"],
    ROOT,
  );
  const binary = readFileSync(
    join(ROOT, `dist/fallback/mergeship-${version}-linux-${arch}`),
  );
  const asset = `mergeship-${release}-linux-${arch}`;
  const digest = new Bun.CryptoHasher("sha256").update(binary).digest("hex");
  const page = (tag: string) => ({
    id: 1,
    tag_name: tag,
    name: tag,
    body: "a",
    draft: false,
    html_url: `https://github.com/${REPOSITORY}/releases/tag/${tag}`,
  });
  const actions = "c".repeat(40);
  const state: State = {
    npm: {
      [PACKAGE]: {
        "1.0.0": { gitHead: first },
        ...(scenario.unfinalized && { "1.0.1": { gitHead: sha } }),
      },
    },
    github: {
      [HOME_REPOSITORY]: {
        default_branch: "main",
        tags: { v1: actions, [`v${release}`]: actions },
        releases: [
          {
            ...page(`v${release}`),
            assets: {
              [asset]: binary,
              "checksums.txt": `${digest}  ${asset}\n`,
            },
          },
        ],
      },
      [REPOSITORY]: {
        default_branch: "main",
        commits: [{ sha: first }, { sha }],
        tags: { "v1.0.0": first },
        releases: [page("v1.0.0")],
      },
    },
  };
  server.reset(state);
  if (scenario.fails) server.fail(UPLOAD, 403);

  const repository = { full_name: REPOSITORY, default_branch: "main" };
  const event = join(work, "event.json");
  writeFileSync(
    event,
    JSON.stringify({
      repository,
      ...(workflow === "preview" && {
        number: 7,
        pull_request: {
          number: 7,
          title: message,
          head: { ref: "topic", sha, repo: repository },
          base: { ref: "main", sha: first, repo: repository },
        },
      }),
    }),
  );

  // Without a file, act asks which image to use.
  writeFileSync(join(home, ".actrc"), "");
  const docker =
    process.env.DOCKER_HOST ??
    run(
      ["docker", "context", "inspect", "-f", "{{.Endpoints.docker.Host}}"],
      ROOT,
    );
  // Docker Desktop leads this name to the loopback address of the machine.
  const url = `http://host.docker.internal:${new URL(server.url).port}`;
  const log: string[] = [];
  const child = Bun.spawn(
    [
      act,
      workflow === "preview" ? "pull_request" : "push",
      "--workflows=.github/workflows/local.yml",
      `--eventpath=${event}`,
      `--platform=ubuntu-latest=${IMAGE}`,
      `--container-architecture=linux/${arch === "x64" ? "amd64" : arch}`,
      "--container-daemon-socket=-",
      "--network=bridge",
      "--no-cache-server",
      `--local-repository=${HOME_REPOSITORY}@v1=${mergeship}`,
      `--action-cache-path=${join(ROOT, "dist/act")}`,
      `--artifact-server-path=${artifacts}`,
      `--env=GITHUB_REPOSITORY=${REPOSITORY}`,
      `--env=GITHUB_API_URL=${url}`,
      `--env=NPM_CONFIG_REGISTRY=${url}/`,
      // Otherwise the installer insists on the GitHub CLI, which the image does not have.
      "--env=RUNNER_ENVIRONMENT=self-hosted",
      // Act keeps this folder for later runs, and the binary is large.
      "--env=RUNNER_TOOL_CACHE=",
      "--secret=GITHUB_TOKEN=",
      "--pull=false",
      "--rm",
    ],
    {
      cwd: project,
      // Nothing else of the developer's environment, and so no token.
      env: { PATH: process.env.PATH, HOME: home, DOCKER_HOST: docker },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "inherit",
    },
  );
  const decoder = new TextDecoder();
  for await (const chunk of child.stdout) {
    const text = decoder.decode(chunk, { stream: true });
    process.stdout.write(text);
    log.push(text);
  }
  await child.exited;

  const lines = log.join("");
  const jobs = Object.fromEntries(
    Object.keys(scenario.jobs).map((id) => {
      const result = new RegExp(`/${id}\\s*\\].*Job (succeeded|failed)`).exec(
        lines,
      )?.[1];
      if (result === undefined) return [id, "skipped"];
      return [id, result === "succeeded" ? "success" : "failure"];
    }),
  );
  const writes = server.writes.map(({ method, path }) => `${method} ${path}`);
  console.log("\njobs  ", JSON.stringify(jobs));
  console.log("writes", JSON.stringify(writes, null, 2));
  finished =
    Bun.deepEquals(jobs, scenario.jobs) &&
    Bun.deepEquals(writes, scenario.writes);
  if (!finished) {
    const { jobs, writes } = scenario;
    console.error("error: expected", JSON.stringify({ jobs, writes }, null, 2));
  }
} finally {
  server.stop();
  rmSync(work, { recursive: true, force: true });
}
process.exit(finished ? 0 : 1);
