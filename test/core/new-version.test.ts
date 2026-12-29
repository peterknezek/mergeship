import { expect, test } from "bun:test";
import {
  findObstacle,
  higherRelease,
  type Obstacle,
  standingOf,
} from "../../src/core/new-version.ts";
import { publishedVersions } from "../../src/core/registry.ts";
import type { Version } from "../../src/core/semver.ts";

const SHA = "a".repeat(40);
const LATER = "b".repeat(40);
const ELSEWHERE = "c".repeat(40);

/** The planned version is 1.1.0. */
const obstacle = ({
  tagTaken = false,
  later = [],
  passedOver = [],
}: {
  tagTaken?: boolean;
  later?: Version[];
  passedOver?: [Version, string | undefined][];
}) =>
  findObstacle({
    version: "1.1.0",
    tagTaken,
    later: later.map((version) => ({ version, tag: "", sha: LATER })),
    passedOver: passedOver.map(([version, source]) => ({ version, source })),
    isLater: async (source) => source === LATER,
  });

for (const [name, given, expected] of [
  ["nothing", {}, undefined],
  ["a lower version", { passedOver: [[[1, 0, 5], ELSEWHERE]] }, undefined],
  ["a lower later tag", { later: [[1, 0, 9]] }, undefined],
  ["a taken tag", { tagTaken: true }, { why: "tag taken" }],
  [
    "a higher later tag",
    { later: [[2, 0, 0]], tagTaken: true },
    { why: "out of date", version: [2, 0, 0] },
  ],
  [
    "the same later tag",
    { later: [[1, 1, 0]], tagTaken: true },
    { why: "out of date", version: [1, 1, 0] },
  ],
  [
    "a higher later version",
    { passedOver: [[[2, 0, 0], LATER]] },
    { why: "out of date", version: [2, 0, 0] },
  ],
  [
    "the same version from a later commit",
    { passedOver: [[[1, 1, 0], LATER]], tagTaken: true },
    { why: "out of date", version: [1, 1, 0] },
  ],
  [
    "a higher version from elsewhere",
    { passedOver: [[[2, 0, 0], ELSEWHERE]] },
    { why: "lower", version: [2, 0, 0] },
  ],
  [
    "a higher version of unknown origin",
    { passedOver: [[[2, 0, 0], undefined]] },
    { why: "lower", version: [2, 0, 0] },
  ],
  [
    "the same version from elsewhere",
    { passedOver: [[[1, 1, 0], ELSEWHERE]] },
    { why: "version taken", version: [1, 1, 0] },
  ],
  [
    "the same version of unknown origin",
    { passedOver: [[[1, 1, 0], undefined]] },
    { why: "origin unknown", version: [1, 1, 0] },
  ],
] as [string, Parameters<typeof obstacle>[0], Obstacle | undefined][]) {
  test(`what stands in the way of 1.1.0: ${name}`, async () => {
    expect(await obstacle(given)).toEqual(expected);
  });
}

for (const [look, standing] of [
  [{ found: false }, "free"],
  [{ found: true, source: SHA }, "done"],
  [{ found: true, source: ELSEWHERE }, "taken"],
  [{ found: true }, "origin unknown"],
] as const) {
  test(`a version that is ${standing}`, () => {
    expect(standingOf(look, SHA)).toBe(standing);
  });
}

for (const [versions, higher] of [
  [[], undefined],
  [["1.0.0", "1.1.0", "2.0.0-rc.1"], undefined],
  [
    ["1.1.1", "1.10.0", "1.0.0"],
    [1, 10, 0],
  ],
] as const) {
  test(`above 1.1.0 in ${versions.join(", ") || "nothing"}`, () => {
    const entries = Object.fromEntries(versions.map((name) => [name, {}]));
    const published = publishedVersions({ versions: entries });
    expect(higherRelease("1.1.0", published)).toEqual(higher as never);
  });
}
