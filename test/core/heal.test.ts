import { expect, test } from "bun:test";
import {
  findUnfinalized,
  MAX_LOOKS,
  publishedWithoutTag,
} from "../../src/core/heal.ts";
import { publishedVersions } from "../../src/core/registry.ts";
import { parseStable, type Version } from "../../src/core/semver.ts";
import { releaseTags } from "../../src/core/version.ts";

interface Project {
  /** Release tags in this history, each with its commit. */
  tags: Record<string, string>;
  /** The tags that have a published GitHub release. */
  pages: string[];
  /** Version to source commit, where `?` is unknown. Missing if publishing is disabled. */
  npm?: Record<string, string>;
  /** Tags that are not in this history. */
  tagsElsewhere?: string[];
}

/** Every commit is named after its version, and `x` is not in this history. */
async function search({ tags, pages, npm, tagsElsewhere = [] }: Project) {
  const looks: string[] = [];
  const sources: string[] = [];
  const list = Object.entries(tags).map(([name, sha]) => ({ name, sha }));
  const entries = Object.keys(npm ?? {}).map((version) => [version, {}]);
  const versions = Object.fromEntries(entries);
  const { finalized, heal, leftOut } = await findUnfinalized({
    tags: releaseTags(list, "v"),
    published: npm && publishedVersions({ versions }),
    history: new Set(["a", "b", "c", "d", "e"]),
    prefix: "v",
    async sourceOf({ version }) {
      const name = version.join(".");
      sources.push(name);
      return npm?.[name] === "?" ? undefined : npm?.[name];
    },
    async hasGitHubRelease(tag) {
      looks.push(tag);
      return pages.includes(tag);
    },
    isTaken: async (tag) => tag in tags || tagsElsewhere.includes(tag),
  });
  return {
    finalized: finalized?.tag,
    heal: heal.map(
      ({ release, previous, hasTag }) =>
        `${previous.tag}..${release.tag} ${release.sha}${hasTag ? " tagged" : ""}`,
    ),
    leftOut: leftOut.map(({ version, why }) => `${version.join(".")} ${why}`),
    looks,
    sources,
  };
}

for (const [name, last, published, expected] of [
  ["a version from this history", "1.0.0", { "1.1.0": "new" }, ["1.1.0"]],
  ["the last release", "1.1.0", { "1.1.0": undefined }, ["1.1.0"]],
  ["one that has its tag", "1.0.0", { "1.0.0": "old" }, []],
  ["one below every tag", "1.0.0", { "0.9.0": "old" }, []],
  ["one from elsewhere", "1.0.0", { "1.1.0": "other" }, []],
  ["one of unknown origin", "1.0.0", { "1.1.0": undefined }, []],
] as const) {
  test(`published without a tag: ${name}`, () => {
    const versions = Object.entries(published).map(([version, gitHead]) => ({
      version: parseStable(version) as Version,
      gitHead,
      attested: false,
      integrity: undefined,
    }));
    const tags = [{ version: [1, 0, 0], tag: "v1.0.0", sha: "old" } as const];
    const history = new Set(["old", "new"]);
    const found = publishedWithoutTag({
      last: parseStable(last),
      tags,
      versions,
      history,
    });
    expect(found.map((version) => version.join("."))).toEqual([...expected]);
  });
}

test("nothing to heal takes one look and no source commit", async () => {
  const npm = { "1.0.0": "a", "1.1.0": "b" };
  const tags = { "v1.0.0": "a", "v1.1.0": "b" };
  expect(await search({ tags, pages: ["v1.1.0"], npm })).toEqual({
    finalized: "v1.1.0",
    heal: [],
    leftOut: [],
    looks: ["v1.1.0"],
    sources: [],
  });
});

test("a release without a tag is healed", async () => {
  const npm = { "1.0.0": "a", "1.1.0": "b" };
  const found = await search({
    tags: { "v1.0.0": "a" },
    pages: ["v1.0.0"],
    npm,
  });
  expect(found.heal).toEqual(["v1.0.0..v1.1.0 b"]);
  expect(found.leftOut).toEqual([]);
});

test("a release without a GitHub release is healed", async () => {
  const npm = { "1.0.0": "a", "1.1.0": "b" };
  const tags = { "v1.0.0": "a", "v1.1.0": "b" };
  const found = await search({ tags, pages: ["v1.0.0"], npm });
  expect(found.heal).toEqual(["v1.0.0..v1.1.0 b tagged"]);
});

test("several are healed oldest first, by version and not by text", async () => {
  const npm = { "1.8.0": "a", "1.11.0": "d", "1.9.0": "b", "1.10.0": "c" };
  const tags = { "v1.10.0": "c", "v1.8.0": "a" };
  const found = await search({ tags, pages: ["v1.8.0"], npm });
  expect(found.heal).toEqual([
    "v1.8.0..v1.9.0 b",
    "v1.9.0..v1.10.0 c tagged",
    "v1.10.0..v1.11.0 d",
  ]);
});

test("nothing below the highest finalized release is healed", async () => {
  const npm = { "1.0.0": "a", "1.1.0": "b", "1.2.0": "c", "1.3.0": "d" };
  const tags = { "v1.0.0": "a", "v1.1.0": "b", "v1.3.0": "d" };
  const found = await search({ tags, pages: ["v1.0.0", "v1.3.0"], npm });
  expect(found.heal).toEqual([]);
  expect(found.leftOut).toEqual([]);
});

test("without a finalized release nothing is healed or asked of the registry", async () => {
  const npm = { "1.0.0": "a", "1.1.0": "?", "1.2.0": "c" };
  const nothing = { finalized: undefined, heal: [], leftOut: [], sources: [] };
  expect(await search({ tags: { "v1.0.0": "a" }, pages: [], npm })).toEqual({
    ...nothing,
    looks: ["v1.0.0"],
  });
  expect(await search({ tags: {}, pages: [], npm })).toEqual({
    ...nothing,
    looks: [],
  });
});

test("the search for a finalized release ends after many tags", async () => {
  const tags = Object.fromEntries(
    Array.from({ length: MAX_LOOKS + 1 }, (_, i) => [`v1.${i}.0`, "a"]),
  );
  const found = await search({ tags, pages: ["v1.0.0"] });
  expect(found.finalized).toBeUndefined();
  expect(found.looks).toHaveLength(MAX_LOOKS);
});

test("with publishing disabled the tag is enough", async () => {
  const tags = { "v1.0.0": "a", "v1.1.0": "b" };
  const found = await search({ tags, pages: ["v1.0.0"] });
  expect(found.heal).toEqual(["v1.0.0..v1.1.0 b tagged"]);
});

for (const [name, tags, npm, why, tagsElsewhere] of [
  ["of unknown origin", {}, { "1.1.0": "?" }, "unknown", []],
  ["from another history", {}, { "1.1.0": "x" }, "elsewhere", []],
  [
    "tagged, of unknown origin",
    { "v1.1.0": "b" },
    { "1.1.0": "?" },
    "unknown",
    [],
  ],
  [
    "built from another commit than its tag",
    { "v1.1.0": "b" },
    { "1.1.0": "c" },
    "not its tag",
    [],
  ],
  ["tagged but not published", { "v1.1.0": "b" }, {}, "unpublished", []],
  [
    "whose tag is in another history",
    {},
    { "1.1.0": "b" },
    "tag elsewhere",
    ["v1.1.0"],
  ],
] as [
  string,
  Record<string, string>,
  Record<string, string>,
  string,
  string[],
][]) {
  test(`a version ${name} is left out, and the next one is healed`, async () => {
    const found = await search({
      tags: { "v1.0.0": "a", ...tags },
      pages: ["v1.0.0"],
      npm: { "1.0.0": "a", ...npm, "1.2.0": "d" },
      tagsElsewhere,
    });
    expect(found.leftOut).toEqual([`1.1.0 ${why}`]);
    // It still ends the range of the next one, if it is in this history.
    const counts = "v1.1.0" in tags || npm["1.1.0"] === "b";
    expect(found.heal).toEqual([`${counts ? "v1.1.0" : "v1.0.0"}..v1.2.0 d`]);
  });
}
