import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { readPlan } from "../../src/core/plan.ts";
import type { Plan } from "../../src/core/schema.ts";
import { type Commit, startServer } from "../server/server.ts";
import { mergeshipAt, PACKAGE, repo, tempFolder } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => onGitHub([]));
afterEach(() => expect(server.writes).toEqual([]));

type Project = ReturnType<typeof repo>;
type Env = Record<string, string>;

const REPOSITORY = "octo/cat";
const URL = `https://github.com/${REPOSITORY}`;
const TOKEN = "github-token-of-a-test";
const ENV = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF: "refs/heads/main" };

function onGitHub(commits: Commit[]) {
  server.reset({
    github: { [REPOSITORY]: { default_branch: "main", commits } },
  });
}

const plan = ({ path }: Project, env: Env = {}, ...flags: string[]) =>
  mergeshipAt(server, path, ["plan", ...flags], { ...ENV, ...env });

function planIn(folder: string): Plan {
  const text = readFileSync(join(folder, "plan.json"), "utf8");
  const read = readPlan(JSON.parse(text));
  if ("problem" in read) throw new Error(read.problem);
  return read.plan;
}
const notesIn = (folder: string) =>
  readFileSync(join(folder, "notes.md"), "utf8");
const filesOf = ({ path }: Project) => join(path, ".mergeship");

/** Reads a file of outputs the way the runner of GitHub Actions does. */
function outputsIn(file: string): Record<string, string> {
  const lines = readFileSync(file, "utf8").split(/\r\n|\r|\n/);
  const outputs: Record<string, string> = {};
  while (lines.length > 0) {
    const line = lines.shift() as string;
    const [, name, delimiter] = /^([^=]+?)<<(.+)$/.exec(line) ?? [];
    if (name !== undefined) {
      const end = lines.indexOf(delimiter as string);
      if (end === -1) throw new Error(`${name} does not end`);
      outputs[name] = lines
        .splice(0, end + 1)
        .slice(0, -1)
        .join("\n");
    } else if (line !== "") {
      const [key = "", ...value] = line.split("=");
      outputs[key] = value.join("=");
    }
  }
  return outputs;
}

function actionsFiles() {
  const folder = tempFolder();
  const output = join(folder, "output");
  const summary = join(folder, "summary");
  // What an earlier command of the same step wrote.
  writeFileSync(output, "earlier=1\n");
  writeFileSync(summary, "Earlier\n\n");
  return {
    env: { GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary },
    outputs: () => outputsIn(output),
    summary: () => readFileSync(summary, "utf8"),
  };
}

/** Tagged v1.2.4, with a feature that changes two files, a revert pair and other commits. */
function project(): Project {
  const made = repo().commit("fix: released").tag("v1.2.4");
  mkdirSync(join(made.path, "src"));
  for (const file of ["src/glob.ts", "with space ü.md"])
    writeFileSync(join(made.path, file), "");
  made.git("add", "src", "with space ü.md");
  return made
    .commit("feat(glob): add glob support (#42)\n\nSome details.\n")
    .commit("fix: a")
    .commit('Revert "fix: a"')
    .commit("fix: b [skip release]")
    .commit("Update stuff")
    .commit("docs: c");
}

test("writes the plan and the notes", async () => {
  const made = project();
  const shas = made.git("rev-list", "--reverse", "v1.2.4..HEAD").split("\n");
  const { stdout, exitCode } = await plan(made);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.3.0\n");

  const { created_at, ...written } = planIn(filesOf(made));
  expect(created_at).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  const other = {
    body: "",
    breaking: false,
    author: { name: "Octo Cat" },
    files: [],
  };
  const notes = [
    "## Features",
    `- **glob:** add glob support (#42) (${shas[0]?.slice(0, 7)})`,
    `**Full Changelog**: ${URL}/compare/v1.2.4...v1.3.0\n`,
  ].join("\n\n");
  expect(written).toEqual({
    schema_version: 1,
    released: true,
    version: "1.3.0",
    previous: "1.2.4",
    bump: "minor",
    tag: "v1.3.0",
    sha: made.head(),
    branch: "main",
    repository: REPOSITORY,
    package: PACKAGE,
    compare_url: `${URL}/compare/v1.2.4...${made.head()}`,
    heal: [],
    commits: [
      {
        ...other,
        sha: shas[0] as string,
        type: "feat",
        scope: "glob",
        subject: "add glob support (#42)",
        body: "Some details.",
        conventional: true,
        files: ["src/glob.ts", "with space ü.md"],
      },
      {
        ...other,
        sha: shas[4] as string,
        subject: "Update stuff",
        conventional: false,
      },
      {
        ...other,
        sha: shas[5] as string,
        type: "docs",
        subject: "c",
        conventional: true,
      },
    ],
    default_notes: notes,
  });
  expect(notesIn(filesOf(made))).toBe(notes);
});

test("without a registry, the plan names no package", async () => {
  const made = project();
  const config = '[publish]\nregistry = "none"\n';
  writeFileSync(join(made.path, "mergeship.toml"), config);
  await plan(made);
  expect(planIn(filesOf(made)).package).toBeNull();
});

test("a first release has no previous version and no compare link", async () => {
  const made = repo();
  made.git("add", "package.json");
  await plan(made.commit("feat: a"));
  const written = planIn(filesOf(made));
  expect(written).not.toHaveProperty("previous");
  expect(written).not.toHaveProperty("compare_url");
  expect(written.default_notes).not.toContain("Changelog");
  expect(written.commits[0]?.files).toEqual(["package.json"]);
});

test("without a release the plan says why, and replaces older files", async () => {
  const made = project();
  await plan(made);
  made.tag("v1.3.0").commit("docs: d");
  const { stdout, exitCode } = await plan(made);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("");
  const written = planIn(filesOf(made));
  expect(written).toMatchObject({
    released: false,
    reason:
      "No release: the 1 commit since v1.3.0 is docs. This is not an error.",
    previous: "1.3.0",
    bump: "none",
    branch: "main",
    heal: [],
    commits: [{ subject: "d" }],
    default_notes: "",
  });
  expect(written).not.toHaveProperty("version");
  expect(written).not.toHaveProperty("tag");
  expect(notesIn(filesOf(made))).toBe("");
});

test("without a release other branches are refused too", async () => {
  const made = repo().commit("docs: a");
  const result = await plan(made, { GITHUB_REF: "refs/heads/topic" });
  expect(result.exitCode).toBe(3);
  expect(existsSync(filesOf(made))).toBe(false);
});

test("--plan-dir names another folder, relative to the current one", async () => {
  const made = project();
  const files = actionsFiles();
  const folder = join(made.path, "src");
  const { exitCode } = await mergeshipAt(
    server,
    folder,
    ["plan", "--plan-dir", "../out/of here"],
    { ...ENV, ...files.env },
  );
  expect(exitCode).toBe(0);
  expect(planIn(join(made.path, "out/of here")).version).toBe("1.3.0");
  expect(existsSync(filesOf(made))).toBe(false);
  expect(files.outputs()["plan-file"]).toBe(
    join("..", "out", "of here", "plan.json"),
  );
});

test("the default folder is in the repository root, wherever plan runs", async () => {
  const made = project();
  await mergeshipAt(server, join(made.path, "src"), ["plan"], ENV);
  expect(readdirSync(filesOf(made)).sort()).toEqual(["notes.md", "plan.json"]);
});

test("a plan folder that cannot be written is a clear error", async () => {
  const made = project();
  const files = actionsFiles();
  const result = await plan(made, files.env, "--plan-dir", "package.json");
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("package.json");
  expect(result.stderr).toContain("--plan-dir");
  expect(files.outputs()).toEqual({ earlier: "1" });
});

test("a refused plan writes nothing", async () => {
  const made = project();
  const files = actionsFiles();
  server.reset({
    npm: { fixture: { "2.0.0": { gitHead: "e".repeat(40) } } },
  });
  const result = await plan(made, files.env, "--branch", "main");
  expect(result.exitCode).toBe(3);
  expect(existsSync(filesOf(made))).toBe(false);
  expect(files.outputs()).toEqual({ earlier: "1" });
  expect(files.summary()).toBe("Earlier\n\n");
});

test("the repository comes from the remote, or must be named", async () => {
  const made = project();
  const env = { GITHUB_REPOSITORY: "" };
  const run = () => plan(made, env, "--branch", "main");
  const unknown = await run();
  expect(unknown.exitCode).toBe(2);
  expect(unknown.stderr).toContain("GITHUB_REPOSITORY");
  made.git("remote", "add", "origin", "git@github.com:octo/dog.git");
  expect((await run()).exitCode).toBe(0);
  expect(planIn(filesOf(made)).repository).toBe("octo/dog");
});

test("in GitHub Actions a release sets all outputs and the summary", async () => {
  const made = project();
  const files = actionsFiles();
  await plan(made, files.env);
  expect(files.outputs()).toEqual({
    earlier: "1",
    released: "true",
    version: "1.3.0",
    tag: "v1.3.0",
    sha: made.head(),
    bump: "minor",
    previous: "1.2.4",
    heal: "false",
    "notes-file": join(".mergeship", "notes.md"),
    "plan-file": join(".mergeship", "plan.json"),
  });
  const summary = files.summary();
  expect(summary).toStartWith("Earlier\n\n# Release 1.3.0\n\nA minor release,");
  expect(summary).toContain(notesIn(filesOf(made)).trim());
  expect(summary).toMatch(/ignored\n\n- [0-9a-f]{7} Update stuff\n/);
});

test("in GitHub Actions no release sets all outputs and the summary", async () => {
  const made = repo().commit("docs: a");
  const files = actionsFiles();
  await plan(made, files.env);
  expect(files.outputs()).toMatchObject({
    released: "false",
    version: "",
    tag: "",
    sha: made.head(),
    bump: "none",
    previous: "",
    heal: "false",
  });
  expect(files.summary()).toContain("# No release\n\nNo release: the 1 commit");
});

test("--dry-run sets the outputs and the summary, but writes no files", async () => {
  const made = project();
  const files = actionsFiles();
  await plan(
    made,
    { ...files.env, GITHUB_REF: "refs/pull/1/merge" },
    "--dry-run",
  );
  expect(existsSync(filesOf(made))).toBe(false);
  expect(files.outputs()).toMatchObject({
    released: "true",
    version: "1.3.0",
    "notes-file": "",
    "plan-file": "",
  });
  expect(files.summary()).toContain("## Features");
});

test("outputs that cannot be written fail the step, a summary does not", async () => {
  const folder = tempFolder();
  const failed = await plan(project(), { GITHUB_OUTPUT: folder });
  expect(failed.exitCode).toBe(2);
  expect(failed.stderr).toContain("GITHUB_OUTPUT");
  const warned = await plan(project(), { GITHUB_STEP_SUMMARY: folder });
  expect(warned.exitCode).toBe(0);
  expect(warned.stderr).toContain("warning: The job summary");
});

test("no commit or pull request text gets out of its place", async () => {
  const evil = "x\r::set-output name=sha::evil\rversion=6.6.6\r# <!-- `";
  const made = repo()
    .commit("fix: released")
    .tag("v1.2.4")
    .commit(`feat: ${evil}\n\nBREAKING CHANGE: a\nversion<<E\n6.6.6\nE\n# <h1>`)
    .commit(`${evil} oops`)
    .commit("fix: z");
  const [first = "", second = "", third = ""] = made
    .git("rev-list", "--reverse", "v1.2.4..HEAD")
    .split("\n");
  onGitHub([
    { sha: made.git("rev-parse", "v1.2.4") },
    {
      sha: first,
      login: "x\n# evil",
      pulls: [
        {
          number: 1,
          title: evil,
          body: `${evil}\nversion=6.6.6`,
          labels: [{ name: evil }],
          html_url: "https://x",
          merged_at: "2026-12-29T14:00:00Z",
        },
      ],
    },
    { sha: second },
    { sha: third, login: "hubot" },
  ]);
  const files = actionsFiles();
  const { exitCode, stderr } = await plan(made, {
    ...files.env,
    GITHUB_TOKEN: TOKEN,
  });
  expect(exitCode).toBe(0);
  expect(stderr).not.toMatch(/^\s*::|\r/m);
  expect(files.outputs()).toMatchObject({
    version: "2.0.0",
    sha: made.head(),
  });
  expect(Object.keys(files.outputs())).toHaveLength(10);

  const lines = (text: string) =>
    text.split(/[\r\n]+/).filter((line) => /^\S/.test(line));
  const breaking = expect.stringMatching(/^- x ::set-output .*\)$/);
  const inNotes = [
    "## Breaking Changes",
    breaking,
    "## Features",
    breaking,
    "## Bug Fixes",
    `- z (${third.slice(0, 7)}) by @hubot`,
    expect.stringContaining("**Full Changelog**"),
  ];
  expect(lines(notesIn(filesOf(made)))).toEqual(inNotes);
  expect(lines(files.summary())).toEqual([
    "Earlier",
    "# Release 2.0.0",
    expect.stringContaining("A major release"),
    ...inNotes,
    "## Not conventional and ignored",
    expect.stringMatching(/^- [0-9a-f]{7} x ::set-output .* oops$/),
  ]);
  expect(notesIn(filesOf(made)) + files.summary()).not.toMatch(/<(?!<)[!h]/);
  // The plan keeps the text as it is. Only a program reads it.
  expect(planIn(filesOf(made)).commits[0]?.pr?.title).toBe(evil);
});

test("neither tokens nor other environment values are in the files", async () => {
  const made = project();
  const secrets = {
    GITHUB_TOKEN: "secret-github",
    NPM_TOKEN: "secret-npm",
    NODE_AUTH_TOKEN: "secret-node",
    AGENT_API_KEY: "secret-agent",
    GITHUB_ACTOR: "secret-actor",
    GITHUB_SERVER_URL: "https://user:secret-password@github.com",
  };
  const files = actionsFiles();
  expect((await plan(made, { ...files.env, ...secrets })).exitCode).toBe(0);
  const all = [
    readFileSync(join(filesOf(made), "plan.json"), "utf8"),
    notesIn(filesOf(made)),
    files.summary(),
    JSON.stringify(files.outputs()),
  ].join("\n");
  expect(all).toContain(`${URL}/compare/`);
  expect(all).not.toContain("secret");
  expect(all).not.toContain(tempFolder().slice(0, -6));
});
