import { expect, test } from "bun:test";
import { type Bump, bumpFor } from "../../src/core/bump.ts";
import { parse } from "../../src/core/commit.ts";

const cases: [string[], Bump][] = [
  [["fix: a", "docs: b"], "patch"],
  [["fix: a", "feat: b", "chore: c"], "minor"],
  [["feat: a", "fix!: b"], "major"],
  [["fix!: b", "feat: a"], "major"],
  [["docs: a", "chore: b"], "none"],
  [["chore!: drop node 18"], "major"],
  [["perf: a"], "patch"],
  [["update readme"], "none"],
  [["ci: a", "test: a", "refactor: a", "style: a", "build: a"], "none"],
  [["constructor: a"], "none"],
  [[], "none"],
];

for (const [messages, expected] of cases) {
  test(`${messages.join(" + ") || "no commits"} -> ${expected}`, () => {
    const commits = messages.map((message, i) =>
      parse({ sha: String(i), message }),
    );
    expect(bumpFor(commits)).toBe(expected);
  });
}

test("the order of commits never changes the bump", () => {
  const messages = ["docs: a", "fix: b", "feat: c", "chore!: d"];
  for (const subset of [messages, messages.slice(0, 3), messages.slice(0, 2)]) {
    const commits = subset.map((message, i) =>
      parse({ sha: String(i), message }),
    );
    const rotations = commits.map((_, i) => [
      ...commits.slice(i),
      ...commits.slice(0, i),
    ]);
    for (const order of [
      ...rotations,
      ...rotations.map((r) => r.toReversed()),
    ]) {
      expect(bumpFor(order)).toBe(bumpFor(commits));
    }
  }
});
