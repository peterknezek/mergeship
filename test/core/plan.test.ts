import { expect, test } from "bun:test";
import { parse } from "../../src/core/commit.ts";
import {
  compareUrl,
  planCommit,
  readPlan,
  repositoryOf,
} from "../../src/core/plan.ts";
import type { Plan } from "../../src/core/schema.ts";

const SHA = "a".repeat(40);
const SERVER = "https://github.com";

/** The example of the guide's section 7, with full SHAs. */
const PLAN: Plan = {
  schema_version: 1,
  released: true,
  version: "1.3.0",
  previous: "1.2.4",
  bump: "minor",
  tag: "v1.3.0",
  sha: SHA,
  branch: "main",
  repository: "owner/mocks-to-msw",
  package: "mocks-to-msw",
  compare_url: "https://github.com/owner/mocks-to-msw/compare/v1.2.4...9f2c1ab",
  created_at: "2026-12-29T14:00:00Z",
  heal: [{ version: "1.2.4", tag: "v1.2.4", sha: SHA, notes: "" }],
  commits: [
    {
      sha: SHA,
      type: "feat",
      scope: "glob",
      subject: "add glob support (#42)",
      body: "",
      breaking: false,
      conventional: true,
      author: { name: "Octo Cat", login: "octocat" },
      pr: {
        number: 42,
        title: "feat(glob): add glob support",
        body: "...",
        labels: ["feature"],
        url: "https://github.com/owner/mocks-to-msw/pull/42",
      },
      files: ["src/glob.ts", "README.md"],
    },
  ],
  default_notes: "## Features\n\n- **glob:** add glob support (#42)\n",
};
const NOTHING: Plan = {
  schema_version: 1,
  released: false,
  reason: "No release: there are no commits.",
  bump: "none",
  sha: SHA,
  branch: "main",
  repository: "owner/repo",
  package: null,
  created_at: "2026-12-29T14:00:00Z",
  heal: [],
  commits: [],
  default_notes: "",
};

test("reads the plans that this version writes", () => {
  expect(readPlan(PLAN)).toEqual({ plan: PLAN });
  expect(readPlan(NOTHING)).toEqual({ plan: NOTHING });
});

test("a field that a later minor version added is no problem", () => {
  expect(readPlan({ ...PLAN, extra: 1 })).toHaveProperty("plan");
});

for (const [name, content, problem] of [
  ["no object", null, "has no `schema_version`"],
  ["a list", [], "has no `schema_version`"],
  [
    "a later schema",
    { ...PLAN, schema_version: 2 },
    "has the `schema_version` 2, but this version of mergeship reads only 1",
  ],
  ["a text as schema", { ...PLAN, schema_version: "1\n" }, 'version` "1\\n",'],
  ["no SHA", { ...PLAN, sha: undefined }, "`sha`"],
  ["a short SHA", { ...PLAN, sha: "abc1234" }, "`sha`"],
  ["a text for released", { ...PLAN, released: "true" }, "`released`"],
  ["an unknown bump", { ...PLAN, bump: "huge" }, "`bump`"],
  ["a release without a version", { ...PLAN, version: undefined }, "`version`"],
  ["a pre-release", { ...PLAN, version: "1.3.0-rc.1" }, "`version`"],
  ["a release without a tag", { ...PLAN, tag: undefined }, "`tag`"],
  ["a tag of another version", { ...PLAN, tag: "v1.4.0" }, "`tag`"],
  ["a tag with a line break", { ...PLAN, tag: "a\nv1.3.0" }, "`tag`"],
  ["a wrong previous version", { ...PLAN, previous: 1 }, "`previous`"],
  ["no branch", { ...PLAN, branch: "" }, "`branch`"],
  ["a path as repository", { ...PLAN, repository: "a/b/../c" }, "`repository`"],
  ["a repository of dots", { ...PLAN, repository: "../.." }, "`repository`"],
  // Reading it as "not published" would skip the check of the registry.
  ["no package", { ...PLAN, package: undefined }, "`package`"],
  ["a path as package", { ...PLAN, package: "../a" }, "`package`"],
  ["no notes", { ...PLAN, default_notes: undefined }, "`default_notes`"],
  ["no commits", { ...PLAN, commits: {} }, "`commits`"],
  ["no list to heal", { ...PLAN, heal: undefined }, "`heal`"],
  ["nothing to heal in the list", { ...PLAN, heal: [null] }, "`heal`"],
  [
    "a wrong SHA to heal",
    {
      ...PLAN,
      heal: [{ version: "1.0.0", tag: "v1.0.0", sha: "", notes: "" }],
    },
    "`heal`",
  ],
] as [string, unknown, string][]) {
  test(`refuses a plan with ${name}`, () => {
    const { problem: found } = readPlan(content) as { problem: string };
    expect(found).toContain(problem);
  });
}

test("a commit in the plan has everything that is known about it", () => {
  const message =
    "feat(api)!: a (#1)\r\n\r\nSome\r\n\r\nBREAKING CHANGE: b\n\n";
  const files = Array.from({ length: 201 }, (_, i) => `${i}.ts`);
  const pr = { number: 1, title: "a", body: "", labels: [], url: "https://x" };
  expect(
    planCommit(
      {
        ...parse({ sha: SHA, message }),
        message,
        authorName: "Octo Cat",
        login: "octocat",
        pull: pr,
      },
      files,
    ),
  ).toEqual({
    sha: SHA,
    type: "feat",
    scope: "api",
    subject: "a (#1)",
    body: "Some\r\n\r\nBREAKING CHANGE: b",
    breaking: true,
    breaking_note: "b",
    conventional: true,
    author: { name: "Octo Cat", login: "octocat" },
    pr,
    files: files.slice(0, 200),
  });
});

test("a commit in the plan leaves out what is not known", () => {
  const message = "Update stuff";
  const commit = { ...parse({ sha: SHA, message }), message };
  expect(planCommit({ ...commit, authorName: "A" }, [])).toEqual({
    sha: SHA,
    subject: "Update stuff",
    body: "",
    breaking: false,
    conventional: false,
    author: { name: "A" },
    files: [],
  });
});

test("the compare link is safe for any tag", () => {
  const link = (from: string, to: string) =>
    compareUrl({ serverUrl: SERVER, repository: "o/r", from, to });
  expect(link("v1.0.0", "v1.1.0")).toBe(
    "https://github.com/o/r/compare/v1.0.0...v1.1.0",
  );
  expect(link("a/b#1.0.0", "a/b 1.1.0")).toBe(
    "https://github.com/o/r/compare/a/b%231.0.0...a/b%201.1.0",
  );
});

for (const [address, repository] of [
  ["https://github.com/o/r.js.git", "o/r.js"],
  ["https://github.com/o/r/", "o/r"],
  ["https://user:secret@GitHub.com/o/r", "o/r"],
  ["git@github.com:o/r.git", "o/r"],
  ["ssh://git@github.com:22/o/r.git", "o/r"],
  ["https://gitlab.com/o/r.git", undefined],
  ["https://github.com.evil.example/o/r", undefined],
  ["https://github.com/o", undefined],
  ["/home/me/github.com/o/r", undefined],
] as const) {
  test(`the repository of ${address} is ${repository}`, () => {
    expect(repositoryOf(address, SERVER)).toBe(repository);
  });
}
