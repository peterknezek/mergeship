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
  [["update readme\n\nBREAKING CHANGE: b"], "major"],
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
    "by header, without the number of the original, as GitHub quotes a title",
    ["feat: b (#42)", 'Revert "feat: b" (#43)\n\nReverts octo/cat#42'],
    [],
  ],
  [
    "by header, without the number and without a body",
    ["feat: b (#42) [skip release]", 'Revert "feat: b" (#43)'],
    [],
  ],
  [
    "the exact header before one with a number",
    ["feat: b", "feat: b (#42)", 'Revert "feat: b"'],
    [1],
  ],
  [
    "not a header with another number",
    ["feat: b (#42)", 'Revert "feat: b (#41)" (#43)'],
    [0, 1],
  ],
  [
    "the pull request that the body names, not the newest",
    [
      "feat: b (#41)",
      "feat: b (#42)",
      'Revert "feat: b" (#43)\n\nReverts octo/cat#41',
    ],
    [1],
  ],
  [
    "the pull request that the body names, not an exact header",
    [
      "feat: b (#7) (#42)",
      "feat: b (#7)",
      'Revert "feat: b (#7)" (#43)\r\n\r\nReverts #42\r\n',
    ],
    [1],
  ],
  [
    "not by header when the pull request in the body is outside the range",
    ["feat: b (#42)", 'Revert "feat: b" (#43)\n\nReverts octo/cat#9'],
    [0, 1],
  ],
  [
    "a commit without a number, although the body names one",
    ["feat: b", 'Revert "feat: b" (#43)\n\nReverts octo/cat#42'],
    [],
  ],
  [
    "by SHA, although the body names a pull request",
    [
      "feat: b (#41)",
      "feat: b (#42)",
      `Revert "feat: b" (#43)\n\nReverts #42${reverts(0)}`,
    ],
    [1],
  ],
  [
    "not a number in the middle of a sentence",
    [
      "feat: b (#41)",
      "feat: b (#42)",
      'Revert "feat: b" (#43)\n\nThis Reverts #41 in part',
    ],
    [0],
  ],
  [
    "a revert of a revert from GitHub's button",
    [
      "feat: b (#42)",
      'Revert "feat: b" (#43)\n\nReverts octo/cat#42',
      'Revert "Revert "feat: b"" (#44)\n\nReverts octo/cat#43',
    ],
    [0],
  ],
  [
    "Reapply from GitHub's button, and its revert",
    [
      "feat: b (#42)",
      'Revert "feat: b" (#43)\n\nReverts octo/cat#42',
      'Reapply "feat: b" (#44)\n\nReverts octo/cat#43',
      'Revert "Reapply "feat: b"" (#45)\n\nReverts octo/cat#44',
    ],
    [],
  ],
  [
    "Reapply from GitHub's button",
    [
      "feat: b (#42)",
      'Revert "feat: b" (#43)\n\nReverts octo/cat#42',
      'Reapply "feat: b" (#44)\n\nReverts octo/cat#43',
    ],
    [0],
  ],
  [
    "by type, with only the number of the revert",
    ["feat: b (#42)", "revert: feat: b (#43)"],
    [],
  ],
  ["by type, without any number", ["feat: b (#42)", "revert: feat: b"], []],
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
