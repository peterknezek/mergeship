import { afterAll, afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "../../src/core/schema.ts";
import { type GitHubRelease, startServer } from "../server/server.ts";
import { API, OTHER, REPOSITORY, release, TOKEN } from "./finalizing.ts";
import { mergeshipAt, PACKAGE, repo, tempFolder } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
afterEach(() => expect(server.writes).toEqual([]));

type Project = ReturnType<typeof repo>;

const URL = `https://github.com/${REPOSITORY}`;
const ENV = {
  GITHUB_REPOSITORY: REPOSITORY,
  GITHUB_REF: "refs/heads/main",
  GITHUB_TOKEN: TOKEN,
};

const plan = (
  { path, git }: Project,
  env: Record<string, string> = {},
  ...flags: string[]
) => {
  const github = server.state.github?.[REPOSITORY];
  const shas = git("rev-list", "--reverse", "HEAD").split("\n");
  if (github) github.commits ??= shas.map((sha) => ({ sha }));
  return mergeshipAt(server, path, ["plan", ...flags], { ...ENV, ...env });
};

const planOf = ({ path }: Project): Plan =>
  JSON.parse(readFileSync(join(path, ".mergeship/plan.json"), "utf8"));

const short = (sha: string) => sha.slice(0, 7);

/** What is published, and which tags have a GitHub release. */
function remote(
  gitHeads: Record<string, string | undefined>,
  pages: (string | GitHubRelease)[],
) {
  const versions = Object.entries(gitHeads).map(([version, gitHead]) => [
    version,
    { gitHead },
  ]);
  server.reset({
    npm: { [PACKAGE]: Object.fromEntries(versions) },
    github: {
      [REPOSITORY]: {
        default_branch: "main",
        releases: pages.map((page) =>
          typeof page === "string" ? release(page, "Notes") : page,
        ),
      },
    },
  });
}

/** 1.0.0 is finalized. 1.1.0 is published but not tagged, 1.2.0 is tagged but has no page. */
function unfinalized() {
  const made = repo().commit("feat: a").tag("v1.0.0");
  const first = made.head();
  const second = made.commit("feat: b").head();
  const third = made.commit("docs: x").commit("feat: c").head();
  made.tag("v1.2.0");
  remote({ "1.0.0": first, "1.1.0": second, "1.2.0": third }, ["v1.0.0"]);
  const notes = (sha: string, subject: string, range: string) =>
    `## Features\n\n- ${subject} (${short(sha)})\n\n**Full Changelog**: ${URL}/compare/${range}\n`;
  const heal = [
    {
      version: "1.1.0",
      tag: "v1.1.0",
      sha: second,
      notes: notes(second, "b", "v1.0.0...v1.1.0"),
    },
    {
      version: "1.2.0",
      tag: "v1.2.0",
      sha: third,
      notes: notes(third, "c", "v1.1.0...v1.2.0"),
    },
  ];
  return { made, heal };
}

test("lists what to heal, and counts the new release from the healed one", async () => {
  const { made, heal } = unfinalized();
  made.commit("fix: d");
  const { exitCode, stdout, stderr } = await plan(made);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.2.1\n");
  expect(stderr).toContain("v1.1.0 (no tag)");
  expect(stderr).toContain("v1.2.0 (no GitHub release)");
  expect(stderr).not.toContain("warning:");
  const written = planOf(made);
  expect(written.heal).toEqual(heal);
  expect(written.previous).toBe("1.2.0");
  expect(written.commits.map(({ subject }) => subject)).toEqual(["d"]);
});

test("heals an untagged last release with nothing new to release", async () => {
  const made = repo().commit("feat: a").tag("v1.0.0").commit("fix: b");
  remote({ "1.0.1": made.head() }, ["v1.0.0"]);
  const output = join(tempFolder(), "output");
  const { exitCode, stdout } = await plan(made, { GITHUB_OUTPUT: output });
  expect(exitCode).toBe(0);
  expect(stdout).toBe("");
  expect(planOf(made)).toMatchObject({
    released: false,
    commits: [],
    heal: [{ version: "1.0.1", sha: made.head() }],
  });
  expect(readFileSync(output, "utf8")).toMatch(/^heal<<(.+)\ntrue\n\1$/m);
});

test("the notes command writes only the notes of the new release", async () => {
  const { made, heal } = unfinalized();
  const folder = tempFolder();
  const runs = join(folder, "runs");
  writeFileSync(runs, "");
  writeFileSync(
    join(folder, "notes.ts"),
    `const fs = require("node:fs");
     fs.appendFileSync(${JSON.stringify(runs)}, process.env.MERGESHIP_TAG + "\\n");
     fs.writeFileSync(process.env.MERGESHIP_OUTPUT, "From the command");`,
  );
  const command = `"${process.execPath}" "${join(folder, "notes.ts")}"`;

  await plan(made, {}, "--notes-command", command);
  expect(planOf(made)).toMatchObject({ released: false, heal });
  expect(readFileSync(runs, "utf8")).toBe("");

  made.commit("fix: d");
  await plan(made, {}, "--notes-command", command);
  expect(planOf(made)).toMatchObject({ version: "1.2.1", heal });
  expect(readFileSync(join(made.path, ".mergeship/notes.md"), "utf8")).toBe(
    "From the command\n",
  );
  expect(readFileSync(runs, "utf8")).toBe("v1.2.1\n");
});

test("a draft does not make a release finalized", async () => {
  const { made, heal } = unfinalized();
  const draft = { ...release("v1.2.0", ""), draft: true };
  server.state.github?.[REPOSITORY]?.releases?.push(draft);
  await plan(made);
  expect(planOf(made).heal).toEqual(heal);
});

test("nothing is healed without a finalized release, and few questions are asked", async () => {
  const { made } = unfinalized();
  remote({ "1.1.0": made.git("rev-parse", "HEAD~2") }, []);
  const { exitCode, stderr } = await plan(made);
  expect(exitCode).toBe(0);
  expect(stderr).toContain("nothing is healed");
  expect(stderr).not.toContain("warning:");
  expect(planOf(made).heal).toEqual([]);
  const looks = server.requests.filter(({ path }) => path.includes("releases"));
  expect(looks.map(({ path }) => path)).toEqual([
    `${API}/releases/tags/v1.2.0`,
    `${API}/releases`,
  ]);
});

test("healing goes by the tags when publishing is disabled", async () => {
  const { made, heal } = unfinalized();
  const config = '[publish]\nregistry = "none"\n';
  writeFileSync(join(made.path, "mergeship.toml"), config);
  await plan(made);
  expect(planOf(made).heal).toMatchObject([
    {
      version: "1.2.0",
      sha: heal[1]?.sha,
      notes: expect.stringContaining("v1.0.0...v1.2.0"),
    },
  ]);
  expect(server.requests.every(({ path }) => path.startsWith("/repos/"))).toBe(
    true,
  );
});

for (const [name, gitHead, message] of [
  ["of unknown origin", undefined, "does not say which commit 1.1.0"],
  ["from elsewhere", OTHER, "1.1.0 was not built from this history"],
] as const) {
  test(`leaves out a version ${name}, with a warning`, async () => {
    const { made, heal } = unfinalized();
    const sha = heal[1]?.sha;
    remote({ "1.1.0": gitHead, "1.2.0": sha }, ["v1.0.0"]);
    const { exitCode, stderr } = await plan(made);
    expect(exitCode).toBe(0);
    expect(stderr).toMatch(/warning: Not healed/);
    expect(stderr).toContain(message);
    expect(planOf(made).heal).toMatchObject([{ version: "1.2.0", sha }]);
  });
}

test("an unknown version is not reported twice", async () => {
  const made = repo().commit("feat: a").tag("v1.0.0").commit("docs: b");
  remote({ "1.0.1": undefined }, ["v1.0.0"]);
  const { stderr } = await plan(made);
  expect(stderr.match(/warning:/g)).toHaveLength(1);
});

test("a tag on another commit is not healed", async () => {
  const made = repo().commit("feat: a").tag("v1.0.0").commit("fix: b");
  const sha = made.head();
  made.checkout("-b", "other").commit("fix: c").tag("v1.0.1").checkout("main");
  remote({ "1.0.1": sha }, ["v1.0.0"]);
  const { stderr } = await plan(made);
  expect(stderr).toContain("the tag v1.0.1 is on a commit outside");
  expect(planOf(made).heal).toEqual([]);
});

for (const [path, answer] of [
  ["releases/tags/v1.2.0", 403],
  ["releases", 404],
  ["releases/tags/*", "rate limit"],
  // All of it.
  ["*", 503],
] as const) {
  test(`${answer} for ${path} leaves healing to a later run`, async () => {
    const { made } = unfinalized();
    server.fail(`GET ${API}/${path}`, answer);
    const { exitCode, stdout, stderr } = await plan(made);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/warning: .*\n.*later run/);
    expect(stderr).toContain("Published without a tag: 1.1.0.");
    expect(planOf(made).heal).toEqual([]);
  });

  test(`${answer} for ${path} stops a new release`, async () => {
    const { made } = unfinalized();
    made.commit("fix: d");
    server.fail(`GET ${API}/${path}`, answer);
    const { exitCode, stdout, stderr } = await plan(made);
    expect(exitCode).toBe(4);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/error: Releases to heal cannot be looked for/);
    expect(stderr).toContain(
      "Once 1.2.1 is finalized, no later run heals an older release.",
    );
    expect(stderr).toContain("Published without a tag: 1.1.0.");
    expect(stderr).toContain("Nothing was changed.");
    expect(existsSync(join(made.path, ".mergeship/plan.json"))).toBe(false);
  });
}

test("a dry run only warns that a new release ends healing", async () => {
  const { made } = unfinalized();
  made.commit("fix: d");
  server.fail(`GET ${API}/releases/tags/v1.2.0`, 403);
  const { exitCode, stdout, stderr } = await plan(made, {}, "--dry-run");
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.2.1\n");
  expect(stderr).toMatch(/warning: Releases to heal cannot be looked for/);
  expect(stderr).toContain("Published without a tag: 1.1.0.");
  expect(stderr).toContain("run plan again before this release goes on");
});

test("the error names no version if every published one has its tag", async () => {
  const { made } = unfinalized();
  made.git("tag", "v1.1.0", "HEAD~2");
  made.commit("fix: d");
  server.fail(`GET ${API}/releases/tags/v1.2.0`, 403);
  const { exitCode, stderr } = await plan(made);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("no later run heals an older release");
  expect(stderr).not.toContain("without a tag");
});

test("healed notes name the authors", async () => {
  const { made, heal } = unfinalized();
  const [sha = "", ...rest] = made
    .git("rev-list", "--reverse", "HEAD")
    .split("\n");
  const repository = server.state.github?.[REPOSITORY];
  if (repository)
    repository.commits = [
      { sha },
      ...rest.map((sha) => ({ sha, login: "octocat" })),
    ];
  await plan(made);
  expect(planOf(made).heal[0]?.notes).toContain(
    `- b (${short(heal[0]?.sha ?? "")}) by @octocat\n`,
  );
});

test("without a token GitHub is not asked, with a warning if a tag is missing", async () => {
  const { made } = unfinalized();
  const env = { GITHUB_TOKEN: "" };
  const tagged = await plan(made, env, "--branch", "main");
  expect(tagged.stderr).toContain("GITHUB_TOKEN");
  expect(tagged.stderr).not.toContain("warning:");
  made.git("tag", "-d", "v1.2.0");
  const { exitCode, stderr } = await plan(made, env, "--branch", "main");
  expect(exitCode).toBe(0);
  expect(stderr).toMatch(/warning: .*GITHUB_TOKEN/);
  expect(planOf(made).heal).toEqual([]);
  made.git("tag", "v1.2.0", "HEAD");
  made.commit("fix: d");
  const next = await plan(made, env, "--branch", "main");
  expect(next.stderr).toMatch(/warning: .*GITHUB_TOKEN/);
  expect(next.stderr).toContain("Once 1.2.1 is finalized, no later run");
  expect(next.stderr).toContain("Published without a tag: 1.1.0.");
  expect(server.requests.some(({ path }) => path.startsWith(API))).toBe(false);
});

test("a dry run without a known repository heals nothing", async () => {
  const { made } = unfinalized();
  const { exitCode, stderr } = await plan(
    made,
    { GITHUB_REPOSITORY: "" },
    "--dry-run",
  );
  expect(exitCode).toBe(0);
  expect(stderr).not.toContain("warning:");
});

test("an attestation that cannot be read leaves healing to a later run", async () => {
  const { made } = unfinalized();
  const predicateType = "https://slsa.dev/provenance/v1";
  const dist = { attestations: { provenance: { predicateType } } };
  const versions = server.state.npm?.[PACKAGE];
  if (versions) versions["1.2.0"] = { dist };
  const { exitCode, stderr } = await plan(made);
  expect(exitCode).toBe(0);
  expect(stderr).toMatch(/warning: .*attestations.*404.*\n.*later run/);
  expect(planOf(made).heal).toEqual([]);
});
