import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../server/server.ts";
import { mergeship, tempFolder } from "./helpers.ts";
import { preview, pullRequest, REPOSITORY } from "./previewing.ts";

// Which version a preview shows. Without a token, so nothing can be written.

const server = startServer();
afterAll(server.stop);
beforeEach(() =>
  server.reset({ github: { [REPOSITORY]: { default_branch: "main" } } }),
);
afterEach(() => expect(server.writes).toEqual([]));

const NO_TOKEN = { GITHUB_TOKEN: "" };

test("squash counts the title as one commit on top of the base branch", async () => {
  const project = pullRequest({ own: ["feat!: ignored"] });
  const { stdout, summary, exitCode } = await preview(
    server,
    project,
    ["--merge-method=squash", "--pr-title=feat(glob): add glob support"],
    NO_TOKEN,
  );
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.3.0\n");
  expect(summary()).toBe(
    `**Release preview:** merging this PR will release **1.3.0** (minor), up from 1.2.4.

## Features

- **glob:** add glob support

`,
  );
});

for (const [method, own, base, version] of [
  // The pull request's own commits do not count for a squash merge.
  ["squash", ["feat!: x"], [], "1.2.5"],
  ["squash", ["feat!: x"], ["feat: unreleased"], "1.3.0"],
  ["merge", ["feat: x", "docs: y"], [], "1.3.0"],
  ["merge", ["fix: x"], ["feat: unreleased"], "1.3.0"],
  ["rebase", ["feat: x"], ["fix: unreleased"], "1.3.0"],
  ["merge", ['Revert "feat: b"'], ["feat: b", "fix: c"], "1.2.5"],
  ["merge", ["Oops\n\nBREAKING CHANGE: x"], [], "2.0.0"],
] as const) {
  test(`${method} of ${own} on top of ${base.join() || "the last release"} gives ${version}`, async () => {
    const project = pullRequest({ own: [...own], base: [...base] });
    const flags = [`--merge-method=${method}`, "--pr-title=fix: title"];
    const merged = await preview(server, project, flags, NO_TOKEN);
    expect(merged.stdout).toBe(`${version}\n`);
    expect(merged.stderr).not.toContain("Merge topic");
    // The same without GitHub's merge commit.
    project.checkout(project.headSha);
    const head = await preview(server, project, flags, NO_TOKEN);
    expect(head.summary()).toBe(merged.summary());
  });
}

test("a counted commit without a type does not break the preview", async () => {
  const flags = ["--merge-method", "squash", "--pr-title", 'Revert "feat: a"'];
  const { exitCode, stdout } = await preview(
    server,
    pullRequest({ own: ["x"] }),
    flags,
    NO_TOKEN,
  );
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.2.5\n");
});

test("the event names the release branch, so GitHub is not asked for it", async () => {
  const file = join(tempFolder(), "event.json");
  const repository = { full_name: REPOSITORY, default_branch: "next" };
  writeFileSync(file, JSON.stringify({ repository }));
  const { stderr } = await preview(
    server,
    pullRequest({ own: ["feat: a"] }),
    ["--pr-title=feat: a"],
    { ...NO_TOKEN, GITHUB_EVENT_PATH: file },
  );
  expect(stderr).toContain("targets main, not the release branch next");
  expect(server.requests.map(({ path }) => path)).not.toContain(
    `/repos/${REPOSITORY}`,
  );
});

test("a release made on the base branch after the merge commit counts", async () => {
  const project = pullRequest({ own: ["fix: x"] });
  project.checkout(project.baseSha).commit("feat: b").tag("v1.3.0");
  project.git("update-ref", "refs/remotes/origin/main", project.head());
  project.checkout(project.mergeSha);
  for (const method of ["squash", "merge", "rebase"]) {
    const { stdout } = await preview(
      server,
      project,
      [`--merge-method=${method}`, "--pr-title=fix: x"],
      NO_TOKEN,
    );
    expect(stdout).toBe("1.3.1\n");
  }
});

test("without the base branch, the merge commit tells where it is", async () => {
  const project = pullRequest({ own: ["fix: x"], base: ["feat: b"] });
  project.git("update-ref", "-d", "refs/remotes/origin/main");
  const flags = ["--merge-method=merge"];
  const merged = await preview(server, project, flags, NO_TOKEN);
  expect(merged.stdout).toBe("1.3.0\n");
  project.checkout(project.headSha);
  const head = await preview(server, project, flags, NO_TOKEN);
  expect(head.exitCode).toBe(2);
  expect(head.stderr).toContain("The base branch main is not in this clone.");
  expect(head.stderr).toContain("fetch-depth: 0");
});

test("a merge commit of the author counts for merge, but not for rebase", async () => {
  const project = pullRequest({ own: ["docs: x"], base: ["docs: y"] });
  project.checkout(project.headSha);
  project.git("merge", "--no-ff", "-m", "feat: merged", project.baseSha);
  const run = (method: string) =>
    preview(server, project, [`--merge-method=${method}`], NO_TOKEN);
  expect((await run("merge")).stdout).toBe("1.3.0\n");
  expect((await run("rebase")).stdout).toBe("");
});

for (const [flags, reason] of [
  [["--pr-title=docs: a"], 'type "docs"'],
  [["--pr-title=Update stuff"], "the title is not conventional"],
  [["--pr-title=fix: a [skip release]"], "the title is marked to be skipped"],
  [["--merge-method=merge"], 'type "docs", type "ci", not conventional'],
] as const) {
  test(`a preview says that there is no release: ${reason}`, async () => {
    const own = ["docs: x", "ci: y", "Oops"];
    const { exitCode, stdout, summary, outputs } = await preview(
      server,
      pullRequest({ own }),
      [...flags],
      NO_TOKEN,
    );
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(summary()).toBe(
      `**Release preview:** merging this PR will not create a release (${reason}).\n\n`,
    );
    expect(outputs()).toMatch(/released<<(.+)\nfalse\n\1\n/);
  });
}

test("a pull request into another branch releases nothing", async () => {
  const project = pullRequest({ own: ["feat: x"] });
  const env = { ...NO_TOKEN, GITHUB_BASE_REF: "next" };
  const flags = ["--pr-title=feat: x"];
  const { summary, exitCode } = await preview(server, project, flags, env);
  expect(exitCode).toBe(0);
  expect(summary()).toContain(
    "(it targets next, not the release branch main).",
  );
});

test("on a laptop, the release branch is the base", async () => {
  const project = pullRequest({ own: ["feat: x"], base: ["fix: y"] });
  project.checkout("-b", "topic", project.headSha);
  const env = { GITHUB_REF: "", GITHUB_BASE_REF: "", GITHUB_REPOSITORY: "" };
  const run = (...flags: string[]) =>
    preview(server, project, ["--merge-method=rebase", ...flags], env);
  expect((await run("--branch=main")).stdout).toBe("1.3.0\n");
  const unknown = await run();
  expect(unknown.exitCode).toBe(2);
  expect(unknown.stderr).toContain("--branch");
});

test("no registry token and no notes command are used", async () => {
  const project = pullRequest({ own: ["feat: x"] });
  server.reset({ npmTokens: [], npm: { fixture: {} } });
  const { stdout, summary } = await preview(
    server,
    project,
    ["--pr-title=feat: x", "--notes-command=echo hi > $MERGESHIP_OUTPUT"],
    { ...NO_TOKEN, NPM_TOKEN: "npm-token-of-a-test" },
  );
  expect(stdout).toBe("1.3.0\n");
  expect(summary()).toContain("- x\n");
  expect(server.requests.map(({ path }) => path)).toContain("/fixture");
  expect(server.requests.filter(({ token }) => token)).toEqual([]);
});

for (const [flags, named] of [
  [["--dry-run", "--merge-method=octopus"], "--merge-method"],
  [["--dry-run", "--merge-method=squash"], "--pr-title"],
  [["--dry-run", "--pr-title= "], "--pr-title"],
  [["--pr-title=feat: a"], "--dry-run"],
] as const) {
  test(`usage error: plan ${flags.join(" ")}`, () => {
    const result = mergeship(tempFolder(), "plan", ...flags);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(named);
  });
}
