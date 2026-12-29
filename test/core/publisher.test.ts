import { expect, test } from "bun:test";
import {
  choosePublisher,
  detectManager,
  idTokenClaims,
  type PublisherQuestion,
  provenanceProblem,
} from "../../src/core/publisher.ts";

for (const [files, field, expected] of [
  [["bun.lock"], undefined, { manager: "bun", because: "bun.lock" }],
  [["bun.lockb"], undefined, { manager: "bun", because: "bun.lockb" }],
  [
    ["pnpm-lock.yaml"],
    "npm@11.0.0",
    { manager: "pnpm", because: "pnpm-lock.yaml" },
  ],
  [
    ["package-lock.json"],
    undefined,
    { manager: "npm", because: "package-lock.json" },
  ],
  [
    ["npm-shrinkwrap.json", "package-lock.json"],
    undefined,
    { manager: "npm", because: "npm-shrinkwrap.json" },
  ],
  [
    ["bun.lock", "package-lock.json"],
    "bun@1.5.0",
    { manager: "bun", because: "`packageManager` in package.json" },
  ],
  [
    [],
    "pnpm@12.31.0+sha512.abc",
    { manager: "pnpm", because: "`packageManager` in package.json" },
  ],
  [[], undefined, { manager: "npm", because: "no lockfile" }],
  [[], "yarn@4.0.0", { manager: "npm", because: "no lockfile" }],
  [["yarn.lock"], 7, { manager: "npm", because: "no lockfile" }],
] as const) {
  test(`${files.join(" and ") || "no lockfile"} with ${field}`, () => {
    expect(detectManager(files, field)).toEqual(expected);
  });
}

test("lockfiles of two package managers are not guessed at", () => {
  const { problem } = detectManager(
    ["bun.lock", "pnpm-lock.yaml"],
    undefined,
  ) as { problem: string };
  expect(problem).toContain("bun.lock and pnpm-lock.yaml");
});

const TRUSTED = { trusted: true, provenance: false };
const PROVEN = { trusted: false, provenance: true };
const PLAIN = { trusted: false, provenance: false };
const direct = { use: "direct" };

for (const [manager, version, npm, needs, expected] of [
  ["npm", "11.5.1", "11.5.1", TRUSTED, direct],
  ["npm", "12.0.0", "12.0.0", TRUSTED, direct],
  [
    "npm",
    "11.5.0",
    "11.5.0",
    TRUSTED,
    "npm 11.5.0 has no trusted publishing. It needs npm 11.5.1",
  ],
  ["npm", "9.5.0", "9.5.0", PROVEN, direct],
  [
    "npm",
    "9.4.9",
    "9.4.9",
    PROVEN,
    "npm 9.4.9 has no provenance. It needs npm 9.5.0",
  ],
  ["npm", "6.0.0", "6.0.0", PLAIN, direct],
  ["npm", undefined, undefined, PLAIN, "npm is not installed"],

  ["pnpm", "11.0.0", undefined, TRUSTED, direct],
  ["pnpm", "12.31.0", "8.0.0", { trusted: true, provenance: true }, direct],
  ["pnpm", "10.34.10", "11.5.1", TRUSTED, direct],
  [
    "pnpm",
    "10.34.10",
    "10.9.0",
    TRUSTED,
    "pnpm 10.34.10 publishes with npm, and npm 10.9.0 has no trusted publishing. It needs npm 11.5.1",
  ],
  [
    "pnpm",
    "10.34.10",
    undefined,
    PLAIN,
    "pnpm 10.34.10 publishes with npm, and npm is not installed",
  ],
  ["pnpm", "8.4.0", "9.5.0", PROVEN, direct],
  [
    "pnpm",
    "8.3.9",
    "9.5.0",
    PROVEN,
    "pnpm 8.3.9 has no provenance. It needs pnpm 8.4.0",
  ],
  ["pnpm", undefined, "12.0.0", PLAIN, "pnpm is not installed"],

  ["bun", "1.5.0", undefined, PLAIN, direct],
  [
    "bun",
    "1.5.0",
    "11.17.0",
    TRUSTED,
    { use: "pack", lacks: "trusted publishing" },
  ],
  ["bun", "1.5.0", "9.5.0", PROVEN, { use: "pack", lacks: "provenance" }],
  [
    "bun",
    "1.5.0",
    "11.5.0",
    TRUSTED,
    "bun has no trusted publishing, so npm must publish, and npm 11.5.0 has no trusted publishing",
  ],
  [
    "bun",
    "1.5.0",
    undefined,
    PROVEN,
    "bun has no provenance, so npm must publish, and npm is not installed",
  ],
  ["bun", undefined, "12.0.0", PLAIN, "bun is not installed"],
] as [
  PublisherQuestion["manager"],
  string | undefined,
  string | undefined,
  typeof PLAIN,
  object | string,
][]) {
  test(`${manager} ${version} with npm ${npm}, ${JSON.stringify(needs)}`, () => {
    const versions = { npm, [manager]: version };
    const chosen = choosePublisher({ manager, versions, needs });
    if (typeof expected === "string")
      expect(chosen).toEqual({ problem: expect.stringContaining(expected) });
    else expect(chosen).toEqual(expected as never);
  });
}

const token = (claims: string) =>
  `x.${btoa(claims).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "")}.y`;

test("reads what an ID token says", () => {
  expect(idTokenClaims(token('{"a":"u>?"}'))).toEqual({ a: "u>?" });
  for (const broken of ["", "x.y", token("no json"), token("null"), "x.%.y"])
    expect(idTokenClaims(broken)).toEqual({});
});

const PUBLIC = {
  repository_visibility: "public",
  runner_environment: "github-hosted",
};
for (const [name, access, claims, problem] of [
  ["supported", "public", PUBLIC, undefined],
  ["no ID token", "public", undefined, "id-token: write"],
  [
    "a private repository",
    "public",
    { ...PUBLIC, repository_visibility: "private" },
    "not public",
  ],
  [
    "an own runner",
    "public",
    { ...PUBLIC, runner_environment: "self-hosted" },
    "runner",
  ],
  ["a restricted package", "restricted", PUBLIC, "restricted"],
] as const) {
  test(`provenance: ${name}`, () => {
    const found = provenanceProblem({ access, claims });
    if (problem === undefined) expect(found).toBeUndefined();
    else expect(found).toContain(problem);
  });
}
