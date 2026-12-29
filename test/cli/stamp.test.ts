import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeship, repo, tempFolder } from "./helpers.ts";

const PACKAGE =
  '{\n    "name": "cat",\n    "version": "0.0.0-development"\n}\n';

function project(files: Record<string, string> = {}) {
  const made = repo();
  for (const [name, text] of Object.entries({
    "package.json": PACKAGE,
    ...files,
  }))
    writeFileSync(join(made.path, name), text);
  made.git("add", ".");
  made.commit("feat: a");
  return {
    ...made,
    read: (name: string) => readFileSync(join(made.path, name), "utf8"),
  };
}

test("sets the version and the commit, and nothing else", () => {
  const made = project({ "jsr.json": '{"version":"0","exports":"./a.ts"}' });
  const head = made.head();
  const { exitCode, stdout, stderr } = mergeship(made.path, "stamp", "1.3.0");
  expect(exitCode).toBe(0);
  expect(stdout).toBe("");
  expect(stderr).toContain("1.3.0");
  expect(made.read("package.json")).toBe(
    `{\n    "name": "cat",\n    "version": "1.3.0",\n    "gitHead": "${head}"\n}\n`,
  );
  expect(made.read("jsr.json")).toBe('{"version":"1.3.0","exports":"./a.ts"}');
  // Nothing is committed or staged.
  expect(made.head()).toBe(head);
  expect(made.git("diff", "--name-only").split("\n")).toEqual([
    "jsr.json",
    "package.json",
  ]);
  expect(made.git("diff", "--cached", "--name-only")).toBe("");

  const again = mergeship(made.path, "stamp", "1.3.1-rc.1", "--json");
  expect(JSON.parse(again.stdout)).toEqual({
    version: "1.3.1-rc.1",
    sha: head,
    files: ["package.json", "jsr.json"],
  });
});

test("works in a shallow clone and from a folder inside the repository", () => {
  const origin = project({ "a.txt": "" }).commit("fix: b");
  const clone = tempFolder();
  origin.git("clone", "--quiet", "--depth=1", `file://${origin.path}`, clone);
  expect(mergeship(join(clone, ".git", ".."), "stamp", "1.0.0").exitCode).toBe(
    0,
  );
  const text = readFileSync(join(clone, "package.json"), "utf8");
  expect(JSON.parse(text).gitHead).toBe(origin.head());
});

for (const [name, args, message] of [
  ["no version", [], "The version is missing"],
  ["a version with a prefix", ["v1.3.0"], '"v1.3.0"'],
  ["half a version", ["1.3"], '"1.3"'],
  ["two versions", ["1.3.0", "1.4.0"], "1.4.0"],
] as const) {
  test(`refuses ${name}`, () => {
    const made = project();
    const { exitCode, stderr } = mergeship(made.path, "stamp", ...args);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(message);
    expect(stderr).toContain("Nothing was changed.");
    expect(made.read("package.json")).toBe(PACKAGE);
  });
}

test("a file that cannot be stamped leaves the others alone", () => {
  const made = project({ "jsr.json": "[]" });
  const { exitCode, stderr } = mergeship(made.path, "stamp", "1.3.0");
  expect(exitCode).toBe(2);
  expect(stderr).toContain("jsr.json");
  expect(made.read("package.json")).toBe(PACKAGE);
});

test("needs a package.json and a commit", () => {
  const empty = tempFolder();
  const noCommit = mergeship(empty, "stamp", "1.3.0");
  expect(noCommit.exitCode).toBe(2);
  expect(noCommit.stderr).toContain("no git commit");
  const made = project();
  made.git("rm", "--quiet", "package.json");
  const noPackage = mergeship(made.path, "stamp", "1.3.0");
  expect(noPackage.exitCode).toBe(2);
  expect(noPackage.stderr).toContain("no package.json");
  expect(existsSync(join(made.path, "package.json"))).toBe(false);
});
