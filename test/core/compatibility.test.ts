import { expect, test } from "bun:test";
import { bumpFor } from "../../src/core/bump.ts";
import { parse } from "../../src/core/commit.ts";
import { classify } from "../../src/core/range.ts";
import type { RawCommit } from "../../src/core/schema.ts";
import { parseStable } from "../../src/core/semver.ts";
import { nextRelease } from "../../src/core/version.ts";
import compatibility from "../fixtures/semantic-release/compatibility.json";

function nextVersion(last: string | null, commits: RawCommit[]): string | null {
  const from = last === null ? undefined : parseStable(last);
  const bump = bumpFor(classify(commits.map(parse)).counted);
  return nextRelease(from, bump, "v")?.version ?? null;
}

for (const { name, last, commits, expected } of compatibility.same) {
  test(`like semantic-release: ${name} -> ${expected ?? "no release"}`, () => {
    expect(nextVersion(last, commits)).toBe(expected);
  });
}

for (const range of compatibility.different) {
  const { name, last, commits, semanticRelease, mergeship, why } = range;
  test(`unlike semantic-release: ${name} -> ${mergeship ?? "no release"}, because ${why}`, () => {
    expect(nextVersion(last, commits)).toBe(mergeship);
    expect(mergeship).not.toBe(semanticRelease);
  });
}
