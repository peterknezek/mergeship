import { expect, test } from "bun:test";
import { ignoresSkipMarker, parse } from "../../src/core/commit.ts";
import type { ParsedCommit } from "../../src/core/schema.ts";

const parseMessage = (message: string) => parse({ sha: "abc", message });

test("a conventional header gives type, scope and subject", () => {
  expect(parseMessage("fix(parser): handle empty folder (#42)")).toEqual({
    sha: "abc",
    header: "fix(parser): handle empty folder (#42)",
    conventional: true,
    type: "fix",
    scope: "parser",
    subject: "handle empty folder (#42)",
    breaking: false,
    skip: false,
    pr: 42,
  });
});

for (const header of [
  "feat(api)!: remove v1 handlers",
  "chore!: drop Node 18",
]) {
  test(`breaking: ${header}`, () => {
    expect(parseMessage(header).breaking).toBe(true);
  });
}

for (const header of [
  "Merge pull request #12 from user/branch",
  "Feat: add thing",
  "feat:add thing",
  "feat: ",
  "update stuff",
  "",
]) {
  test(`not conventional: ${JSON.stringify(header)}`, () => {
    expect(parseMessage(header)).toEqual({
      sha: "abc",
      header,
      conventional: false,
      subject: header,
      breaking: false,
      skip: false,
    });
  });
}

test("an unusual line separator does not hide a release", () => {
  expect(parseMessage("feat: a\u2028b").type).toBe("feat");
});

test("only the first line is the header", () => {
  const commit = parseMessage(
    "docs: list changes\r\n\r\n* feat: something\r\n",
  );
  expect(commit.header).toBe("docs: list changes");
  expect(commit.type).toBe("docs");
});

const footers: [string, string, string | undefined][] = [
  [
    "a footer over several lines",
    "fix: read handlers from the default export\n\nBREAKING CHANGE: named exports are no longer picked up.\nMove handlers to the default export.",
    "named exports are no longer picked up.\nMove handlers to the default export.",
  ],
  ["the hyphenated footer", "fix: a\n\nBREAKING-CHANGE: b", "b"],
  [
    "a footer between a body and a trailer",
    "fix: a\n\nSome text.\nBREAKING CHANGE: b\n\nCloses #1",
    "b",
  ],
  [
    "a footer with CRLF line ends",
    "fix: a\r\n\r\nBREAKING CHANGE: b\r\nc\r\n\r\nCloses #1",
    "b\nc",
  ],
  [
    "two footers",
    "fix: a\n\nBREAKING CHANGE: b\n\nBREAKING CHANGE: c",
    "b\n\nc",
  ],
  ["a footer after an exclamation mark", "feat!: a\n\nBREAKING CHANGE: b", "b"],
  ["a footer without text", "fix: a\n\nBREAKING CHANGE:\n\nb", undefined],
  ["a footer in lowercase", "fix: a\n\nbreaking change: b", "b"],
  ["a footer as a squash bullet", "fix: a\n\n* BREAKING CHANGE: b", "b"],
  [
    "a squash bullet between others",
    "fix: a\n\n* fix: b\n* Breaking change: c\n  d\n* docs: e",
    "c\n  d",
  ],
  [
    "two squash bullets",
    "fix: a\n\n* BREAKING CHANGE: b\n* BREAKING CHANGE: c",
    "b\n\nc",
  ],
  [
    "a footer with a list",
    "fix: a\n\nBREAKING CHANGE: these are gone:\n* b\n* c",
    "these are gone:\n* b\n* c",
  ],
  [
    "a footer on a non-conventional commit",
    "update stuff\n\nBREAKING CHANGE: b",
    "b",
  ],
  [
    "a footer on a merge commit",
    "Merge pull request #12 from user/branch\n\nBREAKING CHANGE: b",
    "b",
  ],
];

for (const [name, message, note] of footers) {
  test(`breaking: ${name}`, () => {
    const commit = parseMessage(message);
    expect(commit.breaking).toBe(true);
    expect(commit.breakingNote).toBe(note);
  });
}

for (const message of [
  "fix: a breaking change",
  "fix: a\n\n- BREAKING CHANGE: b",
  "fix: a\n\n  BREAKING CHANGE: b",
  "fix: a\n\nThis is a BREAKING CHANGE: b",
  "fix: a\n\nBREAKING CHANGE b",
  "BREAKING CHANGE: b",
]) {
  test(`not breaking: ${JSON.stringify(message)}`, () => {
    const commit = parseMessage(message);
    expect(commit.breaking).toBe(false);
    expect(commit.breakingNote).toBeUndefined();
  });
}

const skips: [string, { skip: boolean; warn: boolean }][] = [
  ["fix: b [skip release]", { skip: true, warn: false }],
  ["fix: b [release skip]", { skip: true, warn: false }],
  ["fix: b [SKIP Release] (#1)", { skip: true, warn: false }],
  ["update stuff [skip release]", { skip: true, warn: false }],
  ["fix: b [skip ci]", { skip: false, warn: false }],
  ["feat: a (#1)\n\n* fix: b [skip release]", { skip: false, warn: false }],
  ["feat!: drop v1 [skip release]", { skip: false, warn: true }],
  ["feat: a [skip release]\n\nBREAKING CHANGE: b", { skip: false, warn: true }],
  [
    "update stuff [skip release]\n\nBREAKING CHANGE: b",
    { skip: false, warn: true },
  ],
  ["feat!: drop v1", { skip: false, warn: false }],
];

for (const [message, { skip, warn }] of skips) {
  test(`skip marker: ${JSON.stringify(message)}`, () => {
    const commit = parseMessage(message);
    expect(commit.skip).toBe(skip);
    expect(ignoresSkipMarker(commit)).toBe(warn);
  });
}

for (const [header, pr] of [
  ["fix: a (#42)", 42],
  ["fix: a (#42) (#43)", 43],
  ["fix: a (#42) [skip release]", 42],
  ["fix: a (#42) again", undefined],
] as const) {
  test(`pull request ${pr ?? "missing"}: ${header}`, () => {
    expect(parseMessage(header).pr).toBe(pr);
  });
}

const SHA = "2c4c871da6c3d941e36a02eaa6cbdee223143ccf";
const reverts: [string, ParsedCommit["revert"], number?][] = [
  ['Revert "feat: add glob support"', { header: "feat: add glob support" }],
  [
    'Revert "feat: add glob support (#42)" (#43)\n\nReverts octo/repo#42',
    { header: "feat: add glob support (#42)", pr: 42 },
    43,
  ],
  [
    `Revert "feat: a"\n\nThis reverts commit ${SHA}.`,
    { header: "feat: a", sha: SHA },
  ],
  ['Revert "feat: a [skip release]" [release skip]', { header: "feat: a" }],
  [
    `revert(api): feat: a\n\nThis reverts commit ${SHA}.`,
    { header: "feat: a", sha: SHA },
  ],
  ["revert: feat: a [skip release]", { header: "feat: a" }],
  ['Revert "feat: a" for now', undefined],
  ["Revert the last change", undefined],
  [`fix: a\n\nThis reverts commit ${SHA}.`, undefined],
];

for (const [message, revert, pr] of reverts) {
  test(`${revert ? "a" : "not a"} revert: ${JSON.stringify(message)}`, () => {
    const commit = parseMessage(message);
    expect(commit.revert).toEqual(revert);
    expect(commit.pr).toBe(pr);
  });
}

test("a breaking change footer counts on a revert", () => {
  const commit = parseMessage(
    'Revert "feat: a" [skip release]\n\nBREAKING CHANGE: a is gone',
  );
  expect(commit).toMatchObject({
    breaking: true,
    breakingNote: "a is gone",
    skip: false,
  });
});
