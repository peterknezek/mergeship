import { expect, test } from "bun:test";
import {
  attestedCommit,
  findLastRelease,
  type PublishedVersion,
  publishedVersions,
  unlistedLatest,
  withVersion,
} from "../../src/core/registry.ts";
import { releaseTags } from "../../src/core/version.ts";

const SHA = "af79483f3b1ed4a1c0b2a5b7a9d2f3c4e5f60718";
const PROVENANCE = "https://slsa.dev/provenance/v1";

const names = (published: PublishedVersion[]) =>
  published.map(({ version }) => version.join("."));

test("only stable versions are listed, highest first", () => {
  const versions = {
    "1.9.0": {},
    "2.0.0-beta.1": {},
    "1.10.0": {},
    "not a version": {},
    "1.2.5": {},
  };
  expect(names(publishedVersions({ versions }))).toEqual([
    "1.10.0",
    "1.9.0",
    "1.2.5",
  ]);
});

const listed = publishedVersions({ versions: { "1.9.0": {}, "1.2.5": {} } });

for (const [name, tags, version] of [
  ["a new version", { latest: "1.10.0", next: "2.0.0" }, [1, 10, 0]],
  ["a new version that is not the highest", { latest: "1.2.6" }, [1, 2, 6]],
  ["a version that is listed", { latest: "1.2.5" }, undefined],
  ["an unstable version", { latest: "2.0.0-rc.1" }, undefined],
  ["nothing", { next: "2.0.0" }, undefined],
  ["no text", { latest: ["2.0.0", "3.0.0"] }, undefined],
] as const) {
  test(`dist-tags that name ${name} as the latest`, () => {
    expect(unlistedLatest(listed, tags)).toEqual(version as never);
  });
}

test("a version is added in its place", () => {
  const [added] = publishedVersions({ versions: { "1.2.6": {} } });
  expect(names(withVersion(listed, added as PublishedVersion))).toEqual([
    "1.9.0",
    "1.2.6",
    "1.2.5",
  ]);
});

for (const document of [undefined, null, "text", {}, { versions: null }]) {
  test(`a registry document without versions: ${JSON.stringify(document)}`, () => {
    expect(publishedVersions(document)).toEqual([]);
  });
}

for (const [name, gitHead, read] of [
  ["40 characters", SHA, SHA],
  ["64 characters", "b".repeat(64), "b".repeat(64)],
  ["missing", undefined, undefined],
  ["empty", "", undefined],
  ["short", SHA.slice(0, 7), undefined],
  ["uppercase", SHA.toUpperCase(), undefined],
  ["50 characters", "b".repeat(50), undefined],
  ["an option for git", `--output=${SHA}`, undefined],
  ["not text", 1, undefined],
] as const) {
  test(`gitHead that is ${name}`, () => {
    const [entry] = publishedVersions({ versions: { "1.0.0": { gitHead } } });
    expect(entry?.gitHead).toBe(read);
  });
}

for (const [name, entry, announced] of [
  [
    "SLSA 1 provenance",
    { attestations: { provenance: { predicateType: PROVENANCE } } },
    true,
  ],
  [
    "older provenance",
    {
      attestations: {
        provenance: { predicateType: "https://slsa.dev/provenance/v0.2" },
      },
    },
    false,
  ],
  ["no attestation", {}, false],
  ["a broken entry", null, false],
] as const) {
  test(`${name} is ${announced ? "" : "not "}worth reading`, () => {
    const versions = { "1.0.0": { dist: entry } };
    expect(publishedVersions({ versions })[0]?.attested).toBe(announced);
  });
}

/** The real sha512 of an empty input, as npm writes it and as the statement does. */
const INTEGRITY =
  "sha512-z4PhNX7vuL3xVChQ1m2AB9Yg5AULVxXcg/SpIdNs6c5H0NE8XYXysP+DGNKHfuwvY7kxvUdBeoGlODJ6+SfaPg==";
const DIGEST =
  "cf83e1357eefb8bdf1542850d66d8007d620e4050b5715dc83f4a921d36ce9ce47d0d13c5d85f2b0ff8318d2877eec2f63b931bd47417a81a538327af927da3e";

const dependency = {
  uri: "git+https://github.com/Octo/Cat@refs/heads/main",
  digest: { gitCommit: SHA },
};
const statement = (over: { subject?: unknown; resolved?: unknown } = {}) => ({
  subject: over.subject ?? [{ digest: { sha512: DIGEST } }],
  predicate: {
    buildDefinition: { resolvedDependencies: over.resolved ?? [dependency] },
  },
});
const provenance = (content: unknown = statement()) => ({
  predicateType: PROVENANCE,
  statement: content,
});
const npmsOwn = {
  predicateType: "https://github.com/npm/attestation/tree/main/specs/publish",
  statement: {},
};
const commitIn = (
  attestations: Parameters<typeof attestedCommit>[0],
  integrity: string | undefined = INTEGRITY,
  repositoryUrl = "https://github.com/octo/cat",
) => attestedCommit(attestations, { integrity, repositoryUrl });

test("a provenance attestation names the source commit", () => {
  expect(commitIn([npmsOwn, provenance()])).toBe(SHA);
});

for (const [name, attestations] of [
  ["no provenance", [npmsOwn]],
  ["two provenances", [provenance(), provenance()]],
  ["an unreadable statement", [provenance(null)]],
  ["an empty statement", [provenance({})]],
  [
    "two subjects",
    [
      provenance(
        statement({
          subject: [
            { digest: { sha512: DIGEST } },
            { digest: { sha512: DIGEST } },
          ],
        }),
      ),
    ],
  ],
  [
    "another subject",
    [provenance(statement({ subject: [{ digest: { sha512: "00" } }] }))],
  ],
  [
    "two dependencies",
    [provenance(statement({ resolved: [dependency, dependency] }))],
  ],
  [
    "another repository",
    [
      provenance(
        statement({
          resolved: [
            {
              ...dependency,
              uri: "git+https://github.com/octo/cat2@refs/heads/main",
            },
          ],
        }),
      ),
    ],
  ],
  [
    "a short commit",
    [
      provenance(
        statement({
          resolved: [{ ...dependency, digest: { gitCommit: "af79483" } }],
        }),
      ),
    ],
  ],
] as const) {
  test(`the source commit is unknown with ${name}`, () => {
    expect(commitIn([...attestations])).toBeUndefined();
  });
}

for (const integrity of ["", "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=", "sha512-*"]) {
  test(`the source commit is unknown with the integrity "${integrity}"`, () => {
    expect(commitIn([provenance()], integrity)).toBeUndefined();
  });
}

/** Runs the search with the source commit of each version, where `?` is unknown. */
async function find(tag: string | undefined, sources: Record<string, string>) {
  const asked: string[] = [];
  const versions = Object.fromEntries(
    Object.keys(sources).map((version) => [version, {}]),
  );
  const { last, passedOver } = await findLastRelease({
    highestTag: releaseTags(tag ? [{ name: tag, sha: "tagged" }] : [], "v")[0],
    published: publishedVersions({ versions }),
    history: new Set(["old", "new", "tagged"]),
    prefix: "v",
    async sourceOf({ version }) {
      const name = version.join(".");
      asked.push(name);
      return sources[name] === "?" ? undefined : sources[name];
    },
  });
  return {
    last: last && `${last.tag} ${last.sha}`,
    passedOver: passedOver.map(
      ({ version, source }) => `${version.join(".")} ${source ?? "?"}`,
    ),
    asked,
  };
}

test("a version built from this history is the last release without a tag", async () => {
  expect(await find("v1.0.0", { "1.1.0": "new", "1.0.0": "old" })).toEqual({
    last: "v1.1.0 new",
    passedOver: [],
    asked: ["1.1.0"],
  });
});

test("a tag wins over the registry for the same version", async () => {
  expect(await find("v1.0.0", { "1.0.0": "old" })).toEqual({
    last: "v1.0.0 tagged",
    passedOver: [],
    asked: [],
  });
});

test("a tag counts even if its version is not published", async () => {
  expect((await find("v2.0.0", { "1.0.0": "new" })).last).toBe("v2.0.0 tagged");
});

test("versions from elsewhere or of unknown origin are passed over", async () => {
  const sources = { "3.0.0": "elsewhere", "2.0.0": "?", "1.5.0": "new" };
  expect(await find("v1.0.0", sources)).toEqual({
    last: "v1.5.0 new",
    passedOver: ["3.0.0 elsewhere", "2.0.0 ?"],
    asked: ["3.0.0", "2.0.0", "1.5.0"],
  });
  expect((await find("v1.0.0", { "2.0.0": "?" })).last).toBe("v1.0.0 tagged");
  expect((await find(undefined, { "2.0.0": "?" })).last).toBeUndefined();
});
