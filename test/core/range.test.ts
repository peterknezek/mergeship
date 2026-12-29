import { expect, test } from "bun:test";
import { type Bump, bumpFor } from "../../src/core/bump.ts";
import { parse } from "../../src/core/commit.ts";
import { classify } from "../../src/core/range.ts";

/** Commit n of a range, counted from 0, has this SHA. */
const sha = (n: number) => String(n).repeat(40);
const reverts = (n: number) => `\n\nThis reverts commit ${sha(n)}.`;

const classified = (messages: string[]) =>
  classify(messages.map((message, n) => parse({ sha: sha(n), message })));

// Version examples of the guide's section 6, as bumps.
const examples: [string[], Bump][] = [
  [["fix: a", "docs: b"], "patch"],
  [["fix: a", "feat: b", "chore: c"], "minor"],
  [["feat: a", "fix!: b"], "major"],
  [["docs: a", "chore: b"], "none"],
  [["feat: a [skip release]"], "none"],
  [["feat!: a [skip release]", "fix: b"], "major"],
  [["feat: a", 'Revert "feat: a"'], "none"],
  [["feat: a", 'Revert "feat: a" [skip release]'], "none"],
  [["perf: a"], "patch"],
  [["update readme"], "none"],
  [
    [
      "feat: add glob support",
      'Revert "feat: add glob support"',
      "fix: typo in error",
    ],
    "patch",
  ],
  // Bump rules without an example.
  [['Revert "docs: released"'], "patch"],
  [["revert: docs: released"], "patch"],
  [['Revert "feat: released" [skip release]'], "none"],
  [['Revert "feat: a"\n\nBREAKING CHANGE: a is gone'], "major"],
];

for (const [messages, bump] of examples) {
  test(`${JSON.stringify(messages)} -> ${bump}`, () => {
    expect(bumpFor(classified(messages).counted)).toBe(bump);
  });
}

/** Which commits are left after the revert pairs are removed. */
const pairs: [string, string[], number[]][] = [
  ["by header", ["feat: a", "fix: b", 'Revert "feat: a"'], [1]],
  [
    "by header, with the numbers GitHub adds",
    [
      "feat: a (#1)",
      'Revert "feat: a (#1)" (#2)',
      'Revert "Revert "feat: a (#1)" (#2)" (#3)',
    ],
    [0],
  ],
  [
    "by type, with the number GitHub adds",
    ["feat: a", "revert: feat: a (#2)"],
    [],
  ],
  [
    "by type, with the number of the original",
    ["feat: a (#1)", "revert: feat: a (#1)"],
    [],
  ],
  [
    "by header, whatever is marked to be skipped",
    ["feat: a [skip release]", 'Revert "feat: a"'],
    [],
  ],
  [
    "by SHA, not by header",
    ["feat: a", "feat: a", `Revert "feat: a"${reverts(0)}`],
    [1],
  ],
  [
    "by a shortened SHA",
    ["feat: a", 'Revert "feat: b"\n\nThis reverts commit 00000000.'],
    [],
  ],
  [
    "not by header when the SHA is outside the range",
    ["feat: a", `Revert "feat: a"${reverts(9)}`],
    [0, 1],
  ],
  ["the newest match first", ["feat: a", "feat: a", 'Revert "feat: a"'], [0]],
  [
    "each commit once",
    ["feat: a", "feat: a", 'Revert "feat: a"', 'Revert "feat: a"'],
    [],
  ],
  ["only an earlier commit", ['Revert "feat: a"', "feat: a"], [0, 1]],
  [
    "a revert of a revert restores the original",
    ["feat: a", 'Revert "feat: a"', 'Revert "Revert "feat: a""'],
    [0],
  ],
  [
    "Reapply restores the original",
    [
      "feat: a",
      `Revert "feat: a"${reverts(0)}`,
      `Reapply "feat: a"${reverts(1)}`,
    ],
    [0],
  ],
  [
    "a revert of Reapply removes the original again",
    [
      "feat: a",
      `Revert "feat: a"${reverts(0)}`,
      `Reapply "feat: a"${reverts(1)}`,
      `Revert "Reapply "feat: a""${reverts(2)}`,
    ],
    [],
  ],
];

for (const [name, messages, left] of pairs) {
  test(`revert pairs: ${name}`, () => {
    const { counted, reverted } = classified(messages);
    expect(counted.map((commit) => commit.sha)).toEqual(left.map(sha));
    expect(reverted).toHaveLength(messages.length - left.length);
  });
}

for (const [name, reapply] of [
  ["names a released revert", `Reapply "feat: a"${reverts(9)}`],
  ["names no SHA", 'Reapply "feat: a" (#44)'],
] as const) {
  test(`Reapply ships a change again when it ${name}`, () => {
    const { counted } = classified(["docs: b", reapply]);
    expect(counted.map(({ header }) => header)).toEqual([
      "docs: b",
      reapply.split("\n")[0] as string,
    ]);
    expect(bumpFor(counted)).toBe("patch");
  });
}

test("Reapply without a SHA restores the original by header", () => {
  const { counted } = classified([
    "feat: a",
    'Revert "feat: a"',
    'Reapply "feat: a"',
  ]);
  expect(counted.map(({ header }) => header)).toEqual(["feat: a"]);
});

test("every commit is in one group", () => {
  const { counted, reverted, skipped, ignored } = classified([
    "feat: a",
    'Revert "feat: a"',
    "fix: b [skip release]",
    "update stuff",
    'Revert "feat: released"',
    "docs: c",
  ]);
  const headers = [counted, reverted, skipped, ignored].map((group) =>
    group.map((commit) => commit.header),
  );
  expect(headers).toEqual([
    ['Revert "feat: released"', "docs: c"],
    ["feat: a", 'Revert "feat: a"'],
    ["fix: b [skip release]"],
    ["update stuff"],
  ]);
});
