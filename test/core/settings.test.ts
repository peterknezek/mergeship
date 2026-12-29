import { expect, test } from "bun:test";
import {
  readFlagSetting,
  readSettings,
  withDefaults,
} from "../../src/core/settings.ts";

/** The full example in section 14 of the guide, with its optional keys filled in. */
const FULL_EXAMPLE = `
branch = "main"
tag_prefix = "v"

[publish]
registry = "npm"
access = "public"
provenance = true
package_manager = "bun"

[notes]
command = "bun run scripts/release-notes.ts"
timeout = "5m"
max_bytes = 100000

[notes.groups]
breaking = "Breaking Changes"
feat = "Features"
fix = "Bug Fixes"
perf = "Performance"
revert = "Reverts"
`;

const DEFAULTS = {
  tag_prefix: "v",
  "publish.registry": "npm",
  "publish.access": "public",
  "publish.provenance": true,
  "notes.timeout": 300_000,
  "notes.max_bytes": 100_000,
  "notes.groups.breaking": "Breaking Changes",
  "notes.groups.feat": "Features",
  "notes.groups.fix": "Bug Fixes",
  "notes.groups.perf": "Performance",
  "notes.groups.revert": "Reverts",
};

test("the defaults are those of the guide", () => {
  expect(withDefaults()).toEqual(DEFAULTS as ReturnType<typeof withDefaults>);
});

test("the full example is valid", () => {
  const { settings, problems } = readSettings(Bun.TOML.parse(FULL_EXAMPLE));
  expect(problems).toEqual([]);
  expect(withDefaults(settings)).toEqual({
    ...DEFAULTS,
    branch: "main",
    "publish.package_manager": "bun",
    "notes.command": "bun run scripts/release-notes.ts",
  } as ReturnType<typeof withDefaults>);
});

test("a later source wins over an earlier one", () => {
  const settings = withDefaults(
    { tag_prefix: "file-", branch: "next" },
    { tag_prefix: "" },
  );
  expect(settings.tag_prefix).toBe("");
  expect(settings.branch).toBe("next");
});

for (const [toml, key, value] of [
  ['tag_prefix = ""', "tag_prefix", ""],
  ['publish.registry = "none"', "publish.registry", "none"],
  ['publish.access = "restricted"', "publish.access", "restricted"],
  ["publish.provenance = false", "publish.provenance", false],
  ['publish.package_manager = "pnpm"', "publish.package_manager", "pnpm"],
  ['notes.timeout = "90s"', "notes.timeout", 90_000],
  ['notes.timeout = "30m"', "notes.timeout", 1_800_000],
  ["notes.max_bytes = 1", "notes.max_bytes", 1],
] as const) {
  test(`accepts ${toml}`, () => {
    expect(readSettings(Bun.TOML.parse(toml))).toEqual({
      settings: { [key]: value },
      problems: [],
    });
  });
}

const LINE = "one line of text";
const TIMEOUT = 'a duration of at most 30m, such as "90s"';
const BYTES = "a whole number from 1 to 100000";
for (const [toml, problem] of [
  ["branch = 1", `\`branch\` must be ${LINE}, but is 1.`],
  ['branch = ""', `\`branch\` must be ${LINE}, but is "".`],
  ['branch = "a\\nb"', `\`branch\` must be ${LINE}, but is "a\\nb".`],
  ["branch = 2026-01-02", `\`branch\` must be ${LINE}, but is 2026-01-02.`],
  ['branch = ["a"]', `\`branch\` must be ${LINE}, but is ["a"].`],
  ["[branch]", `\`branch\` must be ${LINE}, but is a table.`],
  [
    "tag_prefix = true",
    "`tag_prefix` must be one line of text or empty, but is true.",
  ],
  [
    'publish.registry = "github"',
    '`publish.registry` must be "npm" or "none", but is "github".',
  ],
  [
    'publish.access = "private"',
    '`publish.access` must be "public" or "restricted", but is "private".',
  ],
  [
    'publish.package_manager = "yarn"',
    '`publish.package_manager` must be "bun", "npm" or "pnpm", but is "yarn".',
  ],
  [
    'publish.provenance = "yes"',
    '`publish.provenance` must be true or false, but is "yes".',
  ],
  ['publish = "npm"', '`publish` must be a table, but is "npm".'],
  ['notes.command = " "', '`notes.command` must be a command, but is " ".'],
  ["notes.timeout = 90", `\`notes.timeout\` must be ${TIMEOUT}, but is 90.`],
  [
    'notes.timeout = "31m"',
    `\`notes.timeout\` must be ${TIMEOUT}, but is "31m".`,
  ],
  [
    'notes.timeout = "0s"',
    `\`notes.timeout\` must be ${TIMEOUT}, but is "0s".`,
  ],
  [
    'notes.timeout = "1h"',
    `\`notes.timeout\` must be ${TIMEOUT}, but is "1h".`,
  ],
  [
    "notes.max_bytes = 100001",
    `\`notes.max_bytes\` must be ${BYTES}, but is 100001.`,
  ],
  ["notes.max_bytes = 0", `\`notes.max_bytes\` must be ${BYTES}, but is 0.`],
  [
    "notes.max_bytes = 1.5",
    `\`notes.max_bytes\` must be ${BYTES}, but is 1.5.`,
  ],
  [
    "notes.max_bytes = inf",
    `\`notes.max_bytes\` must be ${BYTES}, but is Infinity.`,
  ],
  ["notes.groups.feat = 1", `\`notes.groups.feat\` must be ${LINE}, but is 1.`],
] as const) {
  test(`refuses ${toml}`, () => {
    expect(readSettings(Bun.TOML.parse(toml)).problems).toEqual([problem]);
  });
}

for (const [toml, unknown, closest] of [
  ['tag_prefx = "v"', "tag_prefx", "tag_prefix"],
  ['tagPrefix = "v"', "tagPrefix", "tag_prefix"],
  ["[publsh]\naccess = 1", "publsh", "publish"],
  ['publish.acess = "public"', "publish.acess", "publish.access"],
  ['notes.groups.feature = "New"', "notes.groups.feature", "notes.groups.feat"],
  // Right name, wrong table.
  ['timeout = "5m"', "timeout", "notes.timeout"],
  ['publish.tag_prefix = "v"', "publish.tag_prefix", "tag_prefix"],
  // A quoted key with a dot is one key, not a path.
  ['"publish.access" = "public"', '"publish.access"', "publish.access"],
  ['"__proto__" = 1', "__proto__", undefined],
  ["constructor = 1", "constructor", undefined],
  ["publish.constructor = 1", "publish.constructor", undefined],
] as const) {
  test(`refuses the unknown key ${unknown}`, () => {
    const { problems } = readSettings(Bun.TOML.parse(toml));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toStartWith(
      `Unknown key \`${unknown}\`. Did you mean \`${closest ?? ""}`,
    );
  });
}

test("reports every problem at once", () => {
  const { problems } = readSettings({ brnch: "main", notes: { timeout: 1 } });
  expect(problems).toHaveLength(2);
});

test("a key or value cannot control the terminal or the CI log", () => {
  const { problems } = readSettings({
    "a\n::error::b\u009b": 1,
    branch: "\u001b[31m\u009b ##[error]\n",
  });
  expect(problems.join("")).not.toMatch(/\p{Cc}|##\[/u);
});

test("a flag follows the same rules as the key it sets", () => {
  expect(readFlagSetting("--notes-timeout", "notes.timeout", "90s")).toEqual({
    settings: { "notes.timeout": 90_000 },
    problems: [],
  });
  expect(readFlagSetting("--notes-timeout", "notes.timeout", "2h")).toEqual({
    settings: {},
    problems: [`\`--notes-timeout\` must be ${TIMEOUT}, but is "2h".`],
  });
});
