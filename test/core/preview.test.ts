import { expect, test } from "bun:test";
import { parse } from "../../src/core/commit.ts";
import {
  ownPreview,
  previewComment,
  previewText,
  squashCommit,
  whyElsewhere,
  whyNothing,
} from "../../src/core/preview.ts";
import { classify } from "../../src/core/range.ts";

const RELEASE = {
  next: { version: "1.3.0", tag: "v1.3.0" },
  bump: "minor",
  previous: "1.2.4",
  reason: "",
  notes: "## Features\n\n- **glob:** add glob support\n",
} as const;

test("the preview of a release has its notes", () => {
  expect(previewText(RELEASE)).toBe(
    "**Release preview:** merging this PR will release **1.3.0** (minor), up from 1.2.4.\n\n## Features\n\n- **glob:** add glob support\n",
  );
});

test("the preview of a first release names no earlier version", () => {
  const next = { version: "1.0.0", tag: "v1.0.0" };
  expect(
    previewText({ ...RELEASE, next, previous: undefined, notes: "" }),
  ).toBe(
    "**Release preview:** merging this PR will release **1.0.0** (the first release).\n",
  );
});

test("notes that become too long are left out", () => {
  expect(previewText({ ...RELEASE, notes: "@a ".repeat(19_000) })).toBe(
    "**Release preview:** merging this PR will release **1.3.0** (minor), up from 1.2.4.\n\nThe notes are too long to show here.\n",
  );
});

test("a title with several lines has no body", () => {
  const { message } = squashCommit(" feat: a\r\n\nBREAKING CHANGE: b ");
  expect(message).toBe("feat: a BREAKING CHANGE: b");
});

for (const [method, messages, why] of [
  ["squash", ["docs: a"], 'type "docs"'],
  ["squash", ["Oops"], "the title is not conventional"],
  ["squash", ["fix: a [skip release]"], "the title is marked to be skipped"],
  ["merge", [], "it has no commits of its own"],
  ["merge", ["docs: a", "docs: b", "Oops"], 'type "docs", not conventional'],
  ["rebase", ["feat: a", 'Revert "feat: a"'], "reverted before a release"],
  [
    "merge",
    ["a: a", "b: a", "c: a", "d: a", "e: a", "f: a"],
    'type "a", type "b", type "c", type "d", type "e", and more',
  ],
  ["merge", [`${"a".repeat(99)}: a`], `type "${"a".repeat(30)}"`],
] as const) {
  test(`why ${method} of ${messages.length} commits gives no release: ${why}`, () => {
    const own = messages.map((message) => parse({ sha: "", message }));
    expect(whyNothing(own, classify(own), method)).toBe(why);
  });
}

test("the name of a branch cannot leave its place", () => {
  const reason = whyElsewhere("<b>@octocat", "main");
  expect(
    previewText({ ...RELEASE, next: undefined, reason, notes: "" }),
  ).toContain("(it targets &lt;b>`@octocat`, not the release branch main).\n");
});

test("only a comment by the same author that starts with the marker is the preview", () => {
  const body = previewComment("a");
  const user = { login: "octocat" };
  const comments = [
    null,
    { id: "1", body, user },
    { id: 2, body: null, user },
    { id: 3, body: `> ${body}`, user },
    { id: 4, body, user: { login: "mallory" } },
    { id: 5, body, user: null },
  ];
  expect(ownPreview(comments, "octocat")).toBeUndefined();
  const own = { id: 6, body };
  expect(
    ownPreview(
      [...comments, { ...own, user }, { id: 7, body, user }],
      "octocat",
    ),
  ).toEqual(own);
});
