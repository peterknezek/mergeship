import { expect, test } from "bun:test";
import { parse } from "../../src/core/commit.ts";
import {
  finalizeSummary,
  healSummary,
  outputLines,
  publishSummary,
  summary,
} from "../../src/core/outputs.ts";

const SHA = "a".repeat(40);
const commit = (header: string) => parse({ sha: SHA, message: header });
const NOTES = "## Features\n\n- a\n";
const DECIDED = {
  released: true,
  version: "1.3.0",
  previous: "1.2.4",
  bump: "minor",
  sha: SHA,
} as const;

test("every output is written between two delimiters, so a value cannot add another", () => {
  const values = { tag: "a\nversion=6.6.6\nEND", version: undefined };
  expect(outputLines(values, "RANDOM")).toBe(
    "tag<<RANDOM\na\nversion=6.6.6\nEND\nRANDOM\nversion<<RANDOM\n\nRANDOM\n",
  );
});

test("the summary of a release has its notes", () => {
  expect(summary(DECIDED, { notes: NOTES, ignored: [] })).toBe(
    `# Release 1.3.0\n\nA minor release, up from 1.2.4, of commit aaaaaaa.\n\n${NOTES}\n`,
  );
});

test("the summary of a first release names no earlier version", () => {
  const { previous: _, ...first } = DECIDED;
  expect(summary(first, { notes: NOTES, ignored: [] })).toContain(
    "\n\nThe first release, of commit aaaaaaa.\n\n",
  );
});

test("the summary says why there is no release, and lists ignored commits", () => {
  const reason = "No release: the 2 commits since <v>1.0.0 are x.";
  const ignored = [commit("Update <!-- stuff"), commit("# Oops")];
  expect(
    summary(
      { released: false, reason, bump: "none", sha: SHA },
      { notes: "", ignored },
    ),
  ).toBe(
    [
      "# No release",
      "No release: the 2 commits since &lt;v>1.0.0 are x.",
      "## Not conventional and ignored",
      "- aaaaaaa Update &lt;!-- stuff\n- aaaaaaa \\# Oops",
      "",
    ].join("\n\n"),
  );
});

test("the summary lists at most 100 ignored commits", () => {
  const ignored = Array.from({ length: 150 }, (_, i) => commit(`Commit ${i}`));
  const text = summary(DECIDED, { notes: NOTES, ignored });
  expect(text.match(/^- aaaaaaa Commit/gm)).toHaveLength(100);
  expect(text).toContain("- aaaaaaa Commit 99\n- and 50 more");
});

test("the summary of publish names the package and its commit", () => {
  const release = { version: "1.3.0", sha: "0123456789".repeat(4) };
  expect(publishSummary("cat", { ...release, already: false })).toBe(
    "# Published: cat 1.3.0\n\nBuilt from commit 0123456.\n\n",
  );
  expect(publishSummary("cat", { ...release, already: true })).toBe(
    "# Already published: cat 1.3.0\n\nBuilt from commit 0123456.\n\n",
  );
});

test("the summary of finalize links to the GitHub release", () => {
  expect(finalizeSummary("v1.3.0", "https://x/v1.3.0")).toBe(
    "# Released v1.3.0\n\n[GitHub release](<https://x/v1.3.0>)\n\n",
  );
});

test("the summary of a healed release links to its GitHub release", () => {
  expect(healSummary("v1.2.5", "https://x/v1.2.5")).toBe(
    "# Healed v1.2.5\n\n[GitHub release](<https://x/v1.2.5>)\n\n",
  );
});
