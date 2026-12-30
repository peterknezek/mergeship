import { expect, test } from "bun:test";
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { mergeshipWith, repo } from "./helpers.ts";
import { type Project, projectWithNotes, TOKEN } from "./notes-helpers.ts";

const WRITE_ENV =
  'writeFileSync(import.meta.dir + "/env.json", JSON.stringify({ ...process.env, cwd: process.cwd() }));';

const envSeenBy = ({ folder }: Project) =>
  JSON.parse(readFileSync(join(folder, "env.json"), "utf8"));

/** The release goes on with the default notes, and the log says why. */
function expectDefaultNotes(
  project: Project,
  result: ReturnType<Project["run"]>,
  why: string,
) {
  expect(result.stderr).toMatch(/^warning: .*The default notes are used\.$/m);
  expect(result.stderr).toContain(why);
  expect(result).toMatchObject({ exitCode: 0, stdout: "1.3.0\n" });
  expect(project.notes()).toContain("## Features\n\n- b");
  expect(project.notes()).toBe(project.plan().default_notes);
}

test("the command writes the notes, and they are cleaned", () => {
  const project = projectWithNotes(
    'writeFileSync(output, "# " + plan.version + "\\n\\n<!-- a -->" + plan.commits[0].subject + " by @octocat\\r\\n\\n");',
  );
  const summary = join(project.folder, "summary");
  writeFileSync(summary, "");
  const result = project.run([], { GITHUB_STEP_SUMMARY: summary });
  expect(result).toMatchObject({ exitCode: 0, stdout: "1.3.0\n" });
  expect(result.stderr).not.toContain("warning:");
  expect(project.notes()).toBe("# 1.3.0\n\nb by `@octocat`\n");
  expect(project.plan().default_notes).toContain("## Features");
  expect(readFileSync(summary, "utf8")).toContain("b by `@octocat`");
});

test("the command runs in the repository root, with the documented variables", () => {
  const project = projectWithNotes(`${WRITE_ENV} writeFileSync(output, "a");`);
  project.run([], { AGENT_API_KEY: "key", MERGESHIP_PREVIOUS: "x" });
  const env = envSeenBy(project);
  expect(env).toMatchObject({
    MERGESHIP_VERSION: "1.3.0",
    MERGESHIP_TAG: "v1.3.0",
    MERGESHIP_PREVIOUS: "1.2.4",
    AGENT_API_KEY: "key",
  });
  // Only the native one makes a short name of Windows long, such as RUNNER~1.
  const { native } = realpathSync;
  expect(native(env.cwd)).toBe(native(project.path));
  // Nothing is left behind.
  expect(existsSync(env.MERGESHIP_INPUT)).toBe(false);
  expect(existsSync(env.MERGESHIP_OUTPUT)).toBe(false);
});

test("a first release has an empty MERGESHIP_PREVIOUS", () => {
  const project = projectWithNotes(`${WRITE_ENV} writeFileSync(output, "a");`);
  project.git("tag", "--delete", "v1.2.4");
  expect(project.run([], { MERGESHIP_PREVIOUS: "x" }).stdout).toBe("1.0.0\n");
  expect(envSeenBy(project).MERGESHIP_PREVIOUS).toBe("");
});

test("the command gets no registry token and cannot change the outputs of the step", () => {
  const project = projectWithNotes(`${WRITE_ENV} writeFileSync(output, "a");`);
  // The local server does not know this repository. Without a tag there is nothing to look up in it.
  project.git("tag", "--delete", "v1.2.4");
  const files = Object.fromEntries(
    ["OUTPUT", "ENV", "PATH", "STATE", "STEP_SUMMARY"].map((name) => [
      `GITHUB_${name}`,
      join(project.folder, name),
    ]),
  );
  project.run([], {
    ...files,
    NPM_TOKEN: TOKEN,
    NODE_AUTH_TOKEN: TOKEN,
    GITHUB_TOKEN: "github-token-of-a-test",
  });
  const env = envSeenBy(project);
  for (const name of [...Object.keys(files), "NPM_TOKEN", "NODE_AUTH_TOKEN"])
    expect(env).not.toHaveProperty(name);
  // The guide says that the environment is inherited, and forbids only one that can write.
  expect(env.GITHUB_TOKEN).toBe("github-token-of-a-test");
  expect(readFileSync(join(project.folder, "OUTPUT"), "utf8")).toContain(
    "1.0.0",
  );
});

test("the command gets a copy of the plan and cannot change the real one", () => {
  const project = projectWithNotes(`
    writeFileSync(import.meta.dir + "/seen.json", readFileSync(input));
    writeFileSync(input, JSON.stringify({ ...plan, version: "6.6.6" }));
    const real = process.cwd() + "/.mergeship/plan.json";
    writeFileSync(import.meta.dir + "/existed", String(require("node:fs").existsSync(real)));
    require("node:fs").mkdirSync(process.cwd() + "/.mergeship", { recursive: true });
    writeFileSync(real, "{}");
    writeFileSync(output, "a");`);
  expect(project.run().stdout).toBe("1.3.0\n");
  const seen = readFileSync(join(project.folder, "seen.json"), "utf8");
  expect(project.plan()).toEqual(JSON.parse(seen));
  expect(project.plan()).toMatchObject({
    version: "1.3.0",
    sha: project.head(),
  });
  expect(readFileSync(join(project.folder, "existed"), "utf8")).toBe("false");
  expect(project.notes()).toBe("a\n");
});

test("its output goes to the log, where it cannot give commands or show a token", () => {
  const project = projectWithNotes(`
    process.stdout.write("::set-output name=version::6.6.6\\n  ::error::a\\r::warning::b\\n##[error]c\\n");
    process.stderr.write("\\x1b[31m::stop-commands::x\\n##\\x1b[0m[group]d\\n");
    process.stdout.write("e ${TOKEN.slice(0, 7)}");
    await Bun.sleep(50);
    process.stdout.write("${TOKEN.slice(7)} f");
    writeFileSync(output, "a");`);
  const result = project.run([], { NPM_TOKEN: TOKEN, GITHUB_ACTIONS: "true" });
  expect(result.stdout).toBe("1.3.0\n");
  expect(result.stderr).not.toMatch(/^\s*::|##\[|\r/m);
  expect(result.stderr).not.toContain("\x1b");
  expect(result.stderr).not.toContain(TOKEN.slice(7));
  for (const line of [
    "::set-output name=version::6.6.6",
    "  ::error::a",
    "::warning::b",
    "## [error]c",
    "::stop-commands::x",
    "## [group]d",
    "e *** f",
  ])
    expect(result.stderr).toContain(`\nnotes command | ${line}\n`);
});

test("--quiet hides its output, but not a failure", () => {
  const project = projectWithNotes('console.log("hello"); process.exit(3);');
  const { stderr } = project.run(["--quiet"]);
  expect(stderr).toStartWith("warning: The notes command failed");
  expect(stderr).not.toContain("hello");
});

test.each([
  ["process.exit(3);", "failed with exit code 3"],
  ['writeFileSync(output, "a"); process.exit(1);', "exit code 1"],
  ["", "are empty."],
  ['writeFileSync(output, " \\n");', "are empty."],
  ['writeFileSync(output, "<!-- a -->");', "without their HTML comments"],
  ['require("node:fs").rmSync(output);', "left no file"],
  [
    'require("node:fs").rmSync(output); require("node:fs").mkdirSync(output);',
    "left no file",
  ],
  ["writeFileSync(output, Buffer.from([97, 0xff]));", "are not UTF-8"],
  ['writeFileSync(output, "a".repeat(100_001));', "allowed 100000 bytes"],
  ['writeFileSync(output, "@ab ".repeat(24_000));', "allowed 100000 bytes"],
])("falls back to the default notes after %j", (script, why) => {
  const project = projectWithNotes(script);
  expectDefaultNotes(project, project.run(), why);
});

test.skipIf(process.platform === "win32")(
  "a killed command and a pipe in place of the file fall back too",
  () => {
    const killed = projectWithNotes('process.kill(process.pid, "SIGKILL");');
    expectDefaultNotes(killed, killed.run(), "The notes command");
    const pipe = projectWithNotes(
      'require("node:fs").rmSync(output); Bun.spawnSync(["mkfifo", output]);',
    );
    expectDefaultNotes(pipe, pipe.run(), "left no file");
  },
);

test("a command that does not exist and a temporary folder that cannot be made", () => {
  const project = projectWithNotes("");
  expectDefaultNotes(
    project,
    project.run(["--notes-command", "no-such-command-anywhere"]),
    "failed with exit code",
  );
  const missing = join(project.folder, "missing");
  expectDefaultNotes(
    project,
    project.run([], { TMPDIR: missing, TEMP: missing, TMP: missing }),
    "The notes command cannot be run",
  );
});

test("the size limit can be lowered, and the config file can name the command", () => {
  const project = projectWithNotes('writeFileSync(output, "a".repeat(11));');
  const run = () =>
    mergeshipWith(project.env, project.path, "plan", "--branch", "main");
  const settings = `[notes]\ncommand = ${JSON.stringify(project.command)}\n`;
  project.config(`${settings}max_bytes = 10\n`);
  expectDefaultNotes(project, run(), "allowed 10 bytes");
  project.config(`${settings}max_bytes = 11\n`);
  run();
  expect(project.notes()).toBe("aaaaaaaaaaa\n");
});

test("the shell runs the command", () => {
  const project = projectWithNotes("");
  const { stderr } = project.run(["--notes-command", "echo a&& echo b"]);
  expect(stderr).toMatch(/notes command \| a *\nnotes command \| b *\n/);
});

test("the command does not run in a dry run, without a release or for a refused plan", () => {
  const project = projectWithNotes(`${WRITE_ENV} writeFileSync(output, "a");`);
  const ran = () => existsSync(join(project.folder, "env.json"));
  expect(project.run(["--dry-run"]).stdout).toBe("1.3.0\n");
  expect(project.run([], { GITHUB_REF: "refs/heads/topic" }).exitCode).toBe(3);
  project.tag("v1.3.0").commit("docs: c");
  expect(project.run().stdout).toBe("");
  expect(ran()).toBe(false);
  expect(readdirSync(join(project.path, ".mergeship"))).toContain("plan.json");
  project.commit("fix: d");
  project.run();
  expect(ran()).toBe(true);
});

test("a wrong timeout is a usage error", () => {
  const made = repo().commit("feat: a");
  const result = mergeshipWith({}, made.path, "plan", "--notes-timeout", "31m");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("--notes-timeout");
});
