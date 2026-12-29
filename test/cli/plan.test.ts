import { expect, test } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  git,
  mergeship,
  mergeshipWith,
  repo,
  snapshot,
  tempFolder,
} from "./helpers.ts";

test("prints only the next version to standard output", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.2.3")
    .commit("feat: b")
    .commit("fix: c")
    .plan();
  expect(result.stdout).toBe("1.3.0\n");
  expect(result.exitCode).toBe(0);
});

test("shows how the version was decided", () => {
  const { stderr } = repo()
    .commit("feat: a")
    .tag("v1.2.4")
    .commit("feat: add glob support (#42)")
    .commit("docs: update readme")
    .plan();
  expect(stderr).toContain("last release  v1.2.4 (2 commits ago)");
  expect(stderr).toMatch(
    /commits {7}[0-9a-f]{7} feat: add glob support \(#42\)\n {14}[0-9a-f]{7} docs/,
  );
  expect(stderr).toContain("bump          minor");
  expect(stderr).toContain("next version  1.3.0");
});

test("the first release is 1.0.0", () => {
  const result = repo().commit("chore: start").commit("fix: a").plan();
  expect(result.stdout).toBe("1.0.0\n");
  expect(result.stderr).toContain("last release  none");
});

test("nothing releasable succeeds and says why", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.2.4")
    .commit("docs: a")
    .commit("ci: b")
    .commit("docs: c")
    .plan();
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(
    "No release: the 3 commits since v1.2.4 are docs, ci. This is not an error.",
  );
});

test("nothing releasable without a last release says why", () => {
  const { stderr } = repo().commit("docs: a").plan();
  expect(stderr).toContain(
    "No release: the 1 commit is docs. This is not an error.",
  );
});

test("a missing git says what to do", () => {
  const result = mergeshipWith(
    { PATH: tempFolder() },
    tempFolder(),
    "plan",
    "--dry-run",
  );
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("git");
  expect(result.stderr).toContain("Nothing was changed.");
  expect(result.stderr).not.toContain("bug in mergeship");
});

test("text from a repository cannot pose as a command to GitHub Actions", () => {
  const { path } = repo().commit("feat: a");
  const config = '[core]\n\trepositoryformatversion = "##[error]x"\n';
  writeFileSync(join(path, ".git/config"), config);
  const { exitCode, stderr } = mergeship(path, "plan", "--dry-run");
  expect(exitCode).toBe(2);
  expect(stderr).toContain("## [error]x");
  expect(stderr).not.toContain("##[");
});

test("a damaged repository gives a full message, and a stack trace only with --verbose", () => {
  const project = repo().commit("feat: a").commit("feat: b");
  const parent = project.git("rev-parse", "HEAD~1");
  rmSync(
    join(project.path, ".git/objects", parent.slice(0, 2), parent.slice(2)),
    { force: true },
  );
  const result = project.plan();
  expect(result.exitCode).toBe(1);
  expect(result.stderr).not.toContain("Nothing was changed.");
  expect(result.stderr).toContain("not known whether anything was changed");
  expect(result.stderr).toContain("--verbose");
  expect(result.stderr).not.toContain("    at ");
  // No line starts with its text, which GitHub Actions could take for a command.
  expect(project.plan("--verbose").stderr).toMatch(/^stack \| {5}at /m);
});

test("no commits since the last release succeeds and says why", () => {
  const result = repo().commit("feat: a").tag("v1.2.4").plan();
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(
    "No release: there are no commits since v1.2.4.",
  );
});

test("non-conventional commits are reported and ignored", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.0.0")
    .commit("Update stuff")
    .commit("fix: b")
    .plan();
  expect(result.stdout).toBe("1.0.1\n");
  expect(result.stderr).toMatch(
    /warning: 1 commit is not conventional and ignored:\n {2}[0-9a-f]{7} Update stuff/,
  );
});

test("a commit and its revert cancel out", () => {
  const project = repo()
    .commit("feat: a")
    .tag("v1.2.3")
    .commit("feat: b")
    .commit('Revert "feat: b" (#2)');
  const nothing = project.plan();
  expect(nothing.exitCode).toBe(0);
  expect(nothing.stdout).toBe("");
  expect(nothing.stderr).toContain(
    "No release: the 2 commits since v1.2.3 are reverted.",
  );
  expect(nothing.stderr).not.toContain("warning");
  expect(project.commit("fix: c").plan().stdout).toBe("1.2.4\n");
});

test("understands the reverts that git writes", () => {
  const project = repo().commit("feat: a").tag("v1.2.3");
  writeFileSync(join(project.path, "b.txt"), "b");
  project.git("add", "b.txt");
  project.commit("feat: b");
  const versions = Array.from({ length: 4 }, () => {
    project.git("revert", "--no-edit", "HEAD");
    return project.plan().stdout.trim();
  });
  expect(versions).toEqual(["", "1.3.0", "", "1.3.0"]);
});

test("a revert of a released commit is a patch", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.2.3")
    .commit('Revert "feat: a"')
    .plan();
  expect(result.stdout).toBe("1.2.4\n");
  expect(result.stderr).not.toContain("warning");
});

test("a skipped commit gives no release", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.2.3")
    .commit("feat: b [skip release]")
    .commit("docs: c")
    .plan();
  expect(result.exitCode).toBe(0);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain(
    "No release: the 2 commits since v1.2.3 are skipped, docs.",
  );
});

test("a skip marker on a breaking change is ignored with a warning", () => {
  const result = repo()
    .commit("feat: a")
    .tag("v1.2.3")
    .commit("fix: b [skip release]\n\nBREAKING CHANGE: c")
    .plan();
  expect(result.stdout).toBe("2.0.0\n");
  expect(result.stderr).toMatch(
    /warning: 1 commit is breaking, so the skip marker is ignored:\n {2}[0-9a-f]{7} fix: b/,
  );
});

test("commit text cannot control the terminal or the CI log", () => {
  const { stderr } = repo()
    .commit("feat: a \x1b[31mred")
    .commit("::error::fake")
    .commit("a ##[error]b")
    .plan();
  expect(stderr).not.toContain("\x1b");
  expect(stderr).not.toMatch(/^\s*::/m);
  expect(stderr).not.toContain("##[");
});

test("a tag outside the planned history is not the last release", () => {
  const project = repo()
    .commit("feat: a")
    .tag("v1.0.0")
    .checkout("-b", "next")
    .commit("feat!: b");
  project.tag("v2.0.0").checkout("main").commit("fix: c");
  expect(project.plan().stdout).toBe("1.0.1\n");
});

test("tags on commits merged from another branch count", () => {
  const project = repo()
    .commit("feat: a")
    .checkout("-b", "side")
    .commit("fix: b")
    .tag("v1.4.0");
  project.checkout("main").commit("docs: c");
  project.git(
    "merge",
    "--quiet",
    "--no-ff",
    "-m",
    "Merge branch 'side'",
    "side",
  );
  expect(project.commit("fix: d").plan().stdout).toBe("1.4.1\n");
});

test("annotated tags count from the commit they point at", () => {
  const project = repo().commit("feat: a");
  project.git("tag", "-a", "v1.0.0", "-m", "first");
  expect(project.commit("fix: b").plan().stdout).toBe("1.0.1\n");
});

test("--tag-prefix selects other release tags", () => {
  const project = repo()
    .commit("feat: a")
    .tag("v5.0.0")
    .tag("pkg-1.0.0")
    .commit("fix: b");
  expect(project.plan("--tag-prefix", "pkg-").stdout).toBe("1.0.1\n");
  expect(project.plan("--tag-prefix=").stdout).toBe("1.0.0\n");
});

test("refuses when the next tag exists outside this history", () => {
  const project = repo()
    .commit("feat: a")
    .tag("v1.0.0")
    .checkout("-b", "other")
    .commit("fix: b");
  const result = project.tag("v1.0.1").checkout("main").commit("fix: c").plan();
  expect(result.exitCode).toBe(3);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("error: The tag v1.0.1 already exists");
  expect(result.stderr).toContain("remove or fix it by hand");
  expect(result.stderr).toContain("Nothing was changed.");
});

test("refuses a shallow clone and says how to fix it", () => {
  const origin = repo().commit("feat: a").commit("fix: b");
  const clone = tempFolder();
  git(clone, [
    "clone",
    "--quiet",
    "--depth=1",
    Bun.pathToFileURL(origin.path).href,
    ".",
  ]);
  const result = mergeship(clone, "plan", "--dry-run");
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("fetch-depth: 0");
  expect(result.stderr).toContain("Nothing was changed.");
});

test("refuses a folder that is not a repository", () => {
  const result = mergeship(tempFolder(), "plan", "--dry-run");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("not a git repository");
  expect(result.stderr).toContain("--cwd");
});

test("refuses a repository without commits", () => {
  const result = repo().plan();
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("no commits yet");
});

test("--cwd plans another folder, and must exist", () => {
  const project = repo().commit("feat: a");
  const elsewhere = tempFolder();
  expect(
    mergeship(elsewhere, "plan", "--dry-run", "--cwd", project.path).stdout,
  ).toBe("1.0.0\n");
  const missing = mergeship(
    elsewhere,
    "plan",
    "--dry-run",
    "--cwd",
    "no-such-folder",
  );
  expect(missing.exitCode).toBe(2);
  expect(missing.stderr).toContain("no-such-folder");
});

test("changes no file in the repository, including .git", () => {
  const project = repo().commit("feat: a").tag("v1.0.0").commit("feat: b");
  const before = snapshot(project.path);
  expect(Object.keys(before).length).toBeGreaterThan(5);
  expect(project.plan().exitCode).toBe(0);
  expect(snapshot(project.path)).toEqual(before);
});

test("the user's git settings do not change the result", () => {
  const project = repo().commit("feat: a").tag("v1.0.0").commit("feat: b");
  for (const [name, value] of [
    ["log.showSignature", "true"],
    ["color.ui", "always"],
    ["log.decorate", "full"],
    ["tag.sort", "-creatordate"],
  ] as const) {
    project.git("config", name, value);
  }
  expect(project.plan().stdout).toBe("1.1.0\n");
});

test("plans a 5,000-commit repository in under 2 seconds", () => {
  const messages = Array.from({ length: 5000 }, (_, i) => `fix: change ${i}`);
  const project = repo().commits(messages);
  const start = performance.now();
  expect(project.plan().stdout).toBe("1.0.0\n");
  expect(performance.now() - start).toBeLessThan(2000);
}, 30_000);
