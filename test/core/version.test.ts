import { expect, test } from "bun:test";
import type { Bump } from "../../src/core/bump.ts";
import { parseStable } from "../../src/core/semver.ts";
import { nextRelease, releaseTags, type Tag } from "../../src/core/version.ts";

/** The highest release tag. */
const highest = (all: Tag[], prefix: string) => releaseTags(all, prefix)[0];

const tags = (...names: string[]) =>
  names.map((name) => ({ name, sha: `sha-of-${name}` }));

test("the first release tag is the highest version, not the last in the list", () => {
  expect(highest(tags("v1.9.0", "v1.10.0", "v1.2.5"), "v")).toEqual({
    version: [1, 10, 0],
    tag: "v1.10.0",
    sha: "sha-of-v1.10.0",
  });
});

for (const [names, version] of [
  [["v1.2.3", "v2.0.0"], "2.0.0"],
  [["v1.2.3", "v1.2.4"], "1.2.4"],
  [["v1.2.3", "v1.2.3"], "1.2.3"],
] as const) {
  test(`${names.join(", ")} -> ${version}`, () => {
    expect(highest(tags(...names), "v")?.version.join(".")).toBe(version);
  });
}

test("tags that are not release tags are ignored", () => {
  const others = tags(
    "v1",
    "v2.0",
    "v2.0.0-beta.1",
    "v2.0.0+build",
    "v02.0.0",
    "2.0.0",
    "release-v2.0.0",
    "nightly",
    "v99999999999999999999.0.0",
  );
  expect(highest(others, "v")).toBeUndefined();
  expect(highest([...others, ...tags("v1.0.0")], "v")?.version.join(".")).toBe(
    "1.0.0",
  );
});

test("the tag prefix can be changed or empty", () => {
  expect(highest(tags("v1.0.0", "pkg@2.0.0"), "pkg@")?.version.join(".")).toBe(
    "2.0.0",
  );
  expect(highest(tags("v3.0.0", "2.0.0"), "")?.version.join(".")).toBe("2.0.0");
});

const increments: [string | undefined, Bump, string | undefined][] = [
  ["1.2.3", "patch", "1.2.4"],
  ["1.2.3", "minor", "1.3.0"],
  ["1.2.3", "major", "2.0.0"],
  ["0.4.2", "major", "1.0.0"],
  ["0.4.2", "minor", "0.5.0"],
  ["0.4.2", "patch", "0.4.3"],
  [undefined, "patch", "1.0.0"],
  [undefined, "minor", "1.0.0"],
  [undefined, "major", "1.0.0"],
  ["1.2.3", "none", undefined],
  [undefined, "none", undefined],
];

for (const [last, bump, expected] of increments) {
  test(`${last ?? "no release"} + ${bump} -> ${expected ?? "no release"}`, () => {
    const from = last === undefined ? undefined : parseStable(last);
    expect(nextRelease(from, bump, "v")?.version).toBe(expected);
  });
}

test("the next release tag uses the prefix", () => {
  expect(nextRelease([1, 2, 3], "patch", "pkg-")).toEqual({
    version: "1.2.4",
    tag: "pkg-1.2.4",
  });
});
