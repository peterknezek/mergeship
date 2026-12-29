import { expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  mergeship,
  mergeshipInTerminal,
  mergeshipWith,
  repo,
  tempFolder,
} from "./helpers.ts";

const YELLOW_WARNING = "\x1b[33mwarning:\x1b[39m";

function withWarning() {
  return repo()
    .commit("feat: a")
    .tag("v1.2.4")
    .commit("feat: b")
    .commit("Oops");
}

test("--json prints the release as one object, and logs elsewhere", () => {
  const project = withWarning();
  const { stdout, stderr, exitCode } = project.plan("--json");
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toEqual({
    released: true,
    version: "1.3.0",
    previous: "1.2.4",
    bump: "minor",
    tag: "v1.3.0",
    sha: project.git("rev-parse", "HEAD"),
  });
  expect(stderr).toContain("next version  1.3.0");
});

test("--json leaves out the previous version of a first release", () => {
  const plan = JSON.parse(repo().commit("fix: a").plan("--json").stdout);
  expect(plan).toMatchObject({ released: true, version: "1.0.0" });
  expect(plan).not.toHaveProperty("previous");
});

test("--json says why there is no release", () => {
  const project = repo().commit("feat: a").tag("v1.2.4").commit("docs: b");
  const { stdout, exitCode } = project.plan("--json");
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toEqual({
    released: false,
    reason:
      "No release: the 1 commit since v1.2.4 is docs. This is not an error.",
    previous: "1.2.4",
    bump: "none",
    sha: project.git("rev-parse", "HEAD"),
  });
});

test("--json prints no object when the command fails", () => {
  const result = mergeship(tempFolder(), "plan", "--dry-run", "--json");
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("error: ");
});

test("--json also applies to --version and help", () => {
  const version = mergeship(tempFolder(), "--version", "--json");
  expect(JSON.parse(version.stdout).version).toMatch(/^\d+\.\d+\.\d+/);
  const help = mergeship(tempFolder(), "help", "--json");
  expect(JSON.parse(help.stdout).help).toContain("Usage:");
});

test("--quiet keeps only the result, warnings and errors", () => {
  const { stdout, stderr } = withWarning().plan("--quiet");
  expect(stdout).toBe("1.3.0\n");
  expect(stderr).toMatch(/^warning: 1 commit .*\n {2}[0-9a-f]{7} Oops\n$/);
  const failed = mergeship(tempFolder(), "plan", "--dry-run", "--quiet");
  expect(failed.stderr).toContain("error: ");
});

test("--verbose shows which config file is used", () => {
  const project = withWarning();
  expect(project.plan("--verbose").stderr).toContain("config file   none");
  expect(project.plan().stderr).not.toContain("config file");
  const file = join(project.path, "mergeship.toml");
  writeFileSync(file, "");
  expect(project.plan("--verbose").stderr).toMatch(
    /config file {3}\S.*mergeship\.toml/,
  );
});

test("--quiet and --verbose exclude each other", () => {
  const result = withWarning().plan("--quiet", "--verbose");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("--quiet");
  expect(result.stderr).toContain("--verbose");
});

test("output that is not a terminal has no color", () => {
  expect(withWarning().plan().stderr).toContain("\nwarning: ");
});

// Bun can open a pseudo-terminal only on POSIX systems.
test.skipIf(process.platform === "win32")(
  "a terminal gets color, unless --no-color, NO_COLOR or CI is set",
  async () => {
    const { path } = withWarning();
    const run = (env: Record<string, string>, ...flags: string[]) =>
      mergeshipInTerminal(
        { NO_COLOR: "", CI: "", ...env },
        path,
        "plan",
        "--dry-run",
        ...flags,
      );
    expect(await run({})).toContain(YELLOW_WARNING);
    for (const plain of [
      await run({}, "--no-color"),
      await run({ NO_COLOR: "1" }),
      await run({ CI: "true" }),
    ]) {
      expect(plain).toContain("warning: ");
      expect(plain).not.toContain("\x1b");
    }
  },
);

for (const flag of ["--token", "--github-token", "--npm-token"]) {
  for (const args of [[`${flag}=hunter2-hunter2`], [flag, "hunter2-hunter2"]]) {
    test(`a token is refused as a flag: ${args.join(" ")}`, () => {
      for (const line of [
        ["plan", "--dry-run", ...args],
        [...args, "plan", "--dry-run"],
      ]) {
        const result = mergeship(tempFolder(), ...line);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain(flag);
        expect(result.stderr).toContain("environment");
        expect(result.stderr).not.toContain("hunter2");
      }
    });
  }
}

for (const name of ["GITHUB_TOKEN", "NPM_TOKEN", "NODE_AUTH_TOKEN"]) {
  test(`the value of ${name} is masked in all output`, () => {
    const token = "hunter2-hunter2";
    const project = repo().commit(`feat: ${token}`);
    const run = (...flags: string[]) =>
      mergeshipWith(
        { [name]: token },
        project.path,
        "plan",
        "--dry-run",
        ...flags,
      );
    const planned = run("--verbose", "--json", "--tag-prefix", token);
    expect(planned.exitCode).toBe(0);
    expect(JSON.parse(planned.stdout).tag).toBe("***1.0.0");
    expect(planned.stderr).toContain("feat: ***");
    const refused = run("--config", token);
    expect(refused.exitCode).toBe(2);
    for (const { stdout, stderr } of [planned, refused])
      expect(stdout + stderr).not.toContain("hunter2");
  });
}

test("text that looks like a token is masked wherever it comes from", () => {
  const random = "aB3".repeat(12);
  const tokens = [`ghp_${random}`, `github_pat_${random}`, `npm_${random}`];
  const project = repo();
  for (const token of tokens) project.commit(`feat: ${token}`);
  const { stderr } = project.plan();
  expect(stderr).toContain("feat: ***");
  expect(stderr).not.toContain(random);
  const misplaced = project.plan(tokens[0] as string);
  expect(misplaced.stderr).toContain("Unexpected argument: ***");
});
