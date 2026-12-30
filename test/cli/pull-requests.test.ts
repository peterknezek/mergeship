import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "../../src/core/schema.ts";
import { startServer } from "../server/server.ts";
import { mergeshipAt, repo } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
afterEach(() => expect(server.writes).toEqual([]));

const REPOSITORY = "octo/cat";
const TOKEN = "github-token-of-a-test";

type Project = ReturnType<typeof repo>;
let project: Project;
let shas: string[];

const pull = (number: number, fields = {}) => ({
  number,
  title: `feat: ${number}`,
  body: "Why",
  labels: [{ name: "feature" }, { name: "cli" }],
  html_url: `https://github.com/octo/cat/pull/${number}`,
  merged_at: "2026-12-29T14:00:00Z",
  ...fields,
});

beforeEach(() => {
  project = repo()
    .commit("fix: released")
    .tag("v1.0.0")
    .commit("feat: a (#42)")
    .commit("fix: b")
    .commit("docs: c");
  shas = project.git("rev-list", "--reverse", "HEAD").split("\n");
  server.reset({
    github: {
      [REPOSITORY]: {
        default_branch: "main",
        commits: [
          { sha: shas[0] as string, login: "octocat" },
          {
            sha: shas[1] as string,
            login: "octocat",
            pulls: [pull(7, { merged_at: null }), pull(9), pull(42)],
          },
          { sha: shas[2] as string, login: "dependabot[bot]" },
          { sha: shas[3] as string, pulls: [pull(8, { body: null })] },
        ],
      },
    },
  });
});

async function plan(env: Record<string, string> = {}, ...flags: string[]) {
  const result = await mergeshipAt(
    server,
    project.path,
    ["plan", "--branch", "main", ...flags],
    {
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_REF: "refs/heads/main",
      GITHUB_TOKEN: TOKEN,
      ...env,
    },
  );
  return {
    ...result,
    read: (): Plan =>
      JSON.parse(
        readFileSync(join(project.path, ".mergeship/plan.json"), "utf8"),
      ),
  };
}
const paths = () =>
  server.requests
    .map(({ path }) => path)
    .filter((path) => path.startsWith("/repos/"));

test("pull requests and logins are added to the plan and the notes", async () => {
  const { read, stderr } = await plan();
  expect(stderr).not.toContain("warning");
  const { commits, default_notes: notes } = read();
  expect(commits.map(({ author }) => author)).toEqual([
    { name: "Octo Cat", login: "octocat" },
    { name: "Octo Cat", login: "dependabot[bot]" },
    { name: "Octo Cat" },
  ]);
  expect(commits.map(({ pr }) => pr)).toEqual([
    {
      number: 42,
      title: "feat: 42",
      body: "Why",
      labels: ["feature", "cli"],
      url: "https://github.com/octo/cat/pull/42",
    },
    undefined,
    expect.objectContaining({ number: 8, body: "" }),
  ]);
  expect(notes).toContain(`- a (#42) (${shas[1]?.slice(0, 7)}) by @octocat\n`);
  expect(notes).toContain("by @dependabot[bot]\n");
  for (const { path, token } of server.requests)
    if (path.startsWith("/repos/")) expect(token).toBe(TOKEN);
});

test("the authors of a first release are found too", async () => {
  project.git("tag", "-d", "v1.0.0");
  const { read } = await plan();
  expect(read().commits.map(({ author }) => author.login)).toEqual([
    "octocat",
    "octocat",
    "dependabot[bot]",
    undefined,
  ]);
});

test("the authors of more than 100 commits are found", async () => {
  project.commits(Array.from({ length: 120 }, (_, i) => `docs: ${i}`));
  const commits = project
    .git("rev-list", "--reverse", "HEAD")
    .split("\n")
    .map((sha) => ({ sha, login: "octocat" }));
  server.reset({
    github: { [REPOSITORY]: { default_branch: "main", commits } },
  });
  const { read } = await plan();
  expect(read().commits).toHaveLength(123);
  expect(read().commits.every(({ author }) => author.login)).toBe(true);
});

test("without a token GitHub is not asked, and that is no problem", async () => {
  const { exitCode, stderr } = await plan({ GITHUB_TOKEN: "" });
  expect(exitCode).toBe(0);
  expect(stderr).not.toContain("warning");
  expect(paths()).toEqual([]);
});

test("without a release GitHub is asked only about healing", async () => {
  project.tag("v1.1.0").commit("docs: d");
  expect((await plan()).exitCode).toBe(0);
  expect(paths()).toEqual([
    `/repos/${REPOSITORY}/releases/tags/v1.1.0`,
    `/repos/${REPOSITORY}/releases`,
  ]);
});

const COMMITS = "GET /repos/octo/cat/commits*";
const COMPARE = "GET /repos/octo/cat/compare/*";
// Only the pull request data fails. When releases to heal cannot be looked for either, plan stops,
// which heal-plan.test.ts tests.
for (const [name, requests, answer] of [
  ["is down", [COMMITS, COMPARE], 503],
  ["is rate limited", [COMMITS, COMPARE], "rate limit"],
  ["refuses the token", [COMMITS, COMPARE], 401],
  ["allows no pull requests", ["GET /repos/octo/cat/commits/*"], 403],
  ["does not know the commits", [COMMITS, COMPARE], 404],
  [
    "answers nonsense",
    [COMMITS, COMPARE],
    { status: 200, body: { commits: "none" } },
  ],
] as const) {
  test(`plan warns and continues when GitHub ${name} for pull request data`, async () => {
    for (const request of requests) server.fail(request, answer);
    const { exitCode, stdout, stderr, read } = await plan();
    expect(exitCode).toBe(0);
    expect(stdout).toBe("1.1.0\n");
    expect(stderr.match(/warning: /g)).toHaveLength(1);
    expect(stderr).toContain("warning: Some pull request data is missing");
    expect(stderr).toContain(`${server.url}/repos/octo/cat/`);
    expect(stderr).not.toContain(TOKEN);
    expect(read().default_notes).toContain("- a (#42)");
    expect(read().commits.some(({ pr }) => pr)).toBe(false);
  });
}

test("an odd answer about a pull request is left out", async () => {
  server.fail(`GET /repos/octo/cat/commits/${shas[1]}/pulls`, {
    status: 200,
    body: [null, { number: "1" }, { number: 2, merged_at: "x", title: 3 }],
  });
  const { read, exitCode } = await plan();
  expect(exitCode).toBe(0);
  expect(read().commits[0]?.pr).toBeUndefined();
  expect(read().commits[2]?.pr?.number).toBe(8);
});
