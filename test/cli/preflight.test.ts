import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../server/server.ts";
import { mergeshipAt, repo, tempFolder } from "./helpers.ts";

// The checks that --dry-run skips.

const server = startServer();
afterAll(server.stop);
beforeEach(() =>
  server.reset({ github: { "octo/cat": { default_branch: "trunk" } } }),
);
afterEach(() => expect(server.writes).toEqual([]));

const ON_GITHUB = {
  GITHUB_REPOSITORY: "octo/cat",
  GITHUB_REF: "refs/heads/trunk",
};

type Env = Record<string, string>;
const plan = (path: string, env: Env = {}, ...flags: string[]) =>
  mergeshipAt(server, path, ["plan", ...flags], env);

const project = (config = "") => {
  const { path } = repo().commit("feat: a");
  writeFileSync(join(path, "mergeship.toml"), config);
  return path;
};

test("the release branch is the default branch on GitHub", async () => {
  const path = project();
  const right = await plan(path, { ...ON_GITHUB, GITHUB_TOKEN: "gh-token" });
  expect(right.exitCode).toBe(0);
  expect(server.requests).toContainEqual({
    method: "GET",
    path: "/repos/octo/cat",
    token: "gh-token",
  });
  const wrong = await plan(path, {
    ...ON_GITHUB,
    GITHUB_REF: "refs/heads/main",
  });
  expect(wrong.exitCode).toBe(3);
  expect(wrong.stdout).toBe("");
  expect(wrong.stderr).toContain(
    "error: The branch main is not the release branch trunk.",
  );
  expect(wrong.stderr).toContain("Nothing was changed.");
});

/** The file in which GitHub Actions describes the event that started the job. */
const eventFile = (content: string) => {
  const file = join(tempFolder(), "event.json");
  writeFileSync(file, content);
  return file;
};
const event = (branch: unknown, name = "octo/cat") =>
  eventFile(
    JSON.stringify({ repository: { full_name: name, default_branch: branch } }),
  );
const askedForBranch = () =>
  server.requests.some(({ path }) => path === "/repos/octo/cat");

test("in GitHub Actions the event names the default branch, so an outage of GitHub does not matter", async () => {
  server.fail("GET /repos/octo/cat", 500);
  const env = { ...ON_GITHUB, GITHUB_EVENT_PATH: event("trunk") };
  expect((await plan(project(), env)).exitCode).toBe(0);
  const wrong = await plan(project(), {
    ...env,
    GITHUB_REF: "refs/heads/main",
  });
  expect(wrong.exitCode).toBe(3);
  expect(wrong.stderr).toContain("not the release branch trunk");
  const configured = await plan(project('branch = "next"'), env);
  expect(configured.stderr).toContain("not the release branch next");
  expect(askedForBranch()).toBe(false);
});

for (const [what, file] of [
  ["has no repository", eventFile("{}")],
  ["is of another repository", event("main", "octo/dog")],
  ["has a branch that is no text", event(["main"])],
  ["is not valid", eventFile("{")],
  ["is missing", "no-such-file"],
] as const) {
  test(`asks GitHub for the default branch if the event ${what}`, async () => {
    const env = { ...ON_GITHUB, GITHUB_EVENT_PATH: file };
    expect((await plan(project(), env)).exitCode).toBe(0);
    expect(askedForBranch()).toBe(true);
  });
}

test("--branch wins over the config file, and both over GitHub", async () => {
  const path = project('branch = "next"');
  const on = (branch: string, ...flags: string[]) =>
    plan(path, { ...ON_GITHUB, GITHUB_REF: `refs/heads/${branch}` }, ...flags);
  expect((await on("next")).exitCode).toBe(0);
  expect((await on("trunk")).exitCode).toBe(3);
  expect((await on("a/b", "--branch", "a/b")).exitCode).toBe(0);
  expect((await on("next", "--branch", "a/b")).exitCode).toBe(3);
  expect(server.requests.map(({ path }) => path)).not.toContain(
    "/repos/octo/cat",
  );
});

for (const ref of ["refs/pull/7/merge", "refs/tags/trunk"]) {
  test(`${ref} is not the release branch`, async () => {
    const env = { ...ON_GITHUB, GITHUB_REF: ref };
    const { exitCode, stderr } = await plan(project(), env);
    expect(exitCode).toBe(3);
    expect(stderr).toContain(ref);
  });
}

test("outside GitHub Actions the checked-out branch counts", async () => {
  const origin = repo().commit("feat: a");
  const clone = repo();
  clone.git("remote", "add", "origin", origin.path);
  clone.git("fetch", "--quiet", "origin");
  clone.git("remote", "set-head", "origin", "main");
  clone.git("reset", "--quiet", "--hard", "origin/main");
  // The address of a real clone. It is not used here, only written to the plan.
  clone.git("remote", "set-url", "origin", "https://github.com/octo/cat.git");
  expect((await plan(clone.path)).exitCode).toBe(0);
  clone.checkout("-b", "topic");
  expect((await plan(clone.path)).stderr).toContain("The branch topic is not");
  clone.checkout("--detach");
  const detached = await plan(clone.path);
  expect(detached.exitCode).toBe(3);
  expect(detached.stderr).toContain("No branch is checked out");
});

test("an unknown release branch must be named", async () => {
  const { exitCode, stderr } = await plan(project());
  expect(exitCode).toBe(2);
  expect(stderr).toContain("--branch");
});

for (const [answer, exitCode] of [
  [500, 4],
  [404, 4],
  ["rate limit", 4],
] as const) {
  test(`stops when GitHub answers ${answer} for the branch`, async () => {
    server.fail("GET /repos/octo/cat", answer);
    const result = await plan(project(), ON_GITHUB);
    expect(result.exitCode).toBe(exitCode);
    expect(result.stderr).toContain(`${server.url}/repos/octo/cat`);
    expect(result.stderr).toContain("Nothing was changed.");
  });
}

test("--dry-run works on any branch, and asks GitHub nothing", async () => {
  const env = { ...ON_GITHUB, GITHUB_REF: "refs/pull/7/merge" };
  expect((await plan(project(), env, "--dry-run")).stdout).toBe("1.0.0\n");
  expect(server.requests.map(({ path }) => path)).toEqual([
    "/fixture",
    "/-/package/fixture/dist-tags",
  ]);
});

const WORKFLOW = ".github/workflows/release.yml";
const IN_ACTIONS = {
  ...ON_GITHUB,
  GITHUB_WORKFLOW_REF: `octo/cat/${WORKFLOW}@refs/heads/trunk`,
};
const WARNING = `warning: ${WORKFLOW} has no \`concurrency\` group`;

for (const [name, workflow, warns] of [
  ["no group", "on: push", true],
  ["a group", "concurrency:\n  group: release", false],
  ["only a name", "concurrency: release", false],
  [
    "a group that cancels",
    "concurrency:\n  group: release\n  cancel-in-progress: true",
    true,
  ],
  ["broken YAML", "a: [", true],
  ["no file", undefined, true],
] as const) {
  test(`a workflow with ${name} ${warns ? "gives a" : "gives no"} warning`, async () => {
    const path = project();
    if (workflow !== undefined) {
      mkdirSync(join(path, ".github/workflows"), { recursive: true });
      writeFileSync(join(path, WORKFLOW), workflow);
    }
    const { stderr, exitCode } = await plan(path, IN_ACTIONS);
    expect(exitCode).toBe(0);
    if (warns) expect(stderr).toContain(WARNING);
    else expect(stderr).not.toContain("warning:");
  });
}

test("a preview needs no concurrency group", async () => {
  const { stderr } = await plan(project(), IN_ACTIONS, "--dry-run");
  expect(stderr).not.toContain("warning:");
});
