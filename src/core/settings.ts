import { printable } from "./text.ts";

interface Rule<T> {
  /** Completes "must be ...". */
  expected: string;
  /** The value to use, or undefined when the given one is not valid. */
  read(value: unknown): T | undefined;
}

/** The longest notes. GitHub takes 125,000 characters for a GitHub release. */
export const MAX_NOTES_BYTES = 100_000;
const MAX_NOTES_TIMEOUT = 30 * 60_000;

const line: Rule<string> = {
  expected: "one line of text",
  read: (value) => (isLine(value) && value.trim() !== "" ? value : undefined),
};

const lineOrEmpty: Rule<string> = {
  expected: "one line of text or empty",
  read: (value) => (isLine(value) ? value : undefined),
};

const command: Rule<string> = {
  expected: "a command",
  read: (value) =>
    typeof value === "string" && value.trim() !== "" ? value : undefined,
};

const flag: Rule<boolean> = {
  expected: "true or false",
  read: (value) => (typeof value === "boolean" ? value : undefined),
};

/** Read as milliseconds. */
const notesTimeout: Rule<number> = {
  expected: 'a duration of at most 30m, such as "90s"',
  read(value) {
    const match = /^(\d+)([sm])$/.exec(typeof value === "string" ? value : "");
    if (!match) return undefined;
    const duration = Number(match[1]) * (match[2] === "m" ? 60_000 : 1000);
    return duration > 0 && duration <= MAX_NOTES_TIMEOUT ? duration : undefined;
  },
};

const notesBytes: Rule<number> = {
  expected: `a whole number from 1 to ${MAX_NOTES_BYTES}`,
  read: (value) =>
    Number.isInteger(value) &&
    (value as number) >= 1 &&
    (value as number) <= MAX_NOTES_BYTES
      ? (value as number)
      : undefined,
};

function oneOf<const T extends string>(...options: T[]): Rule<T> {
  const quoted = options.map((option) => `"${option}"`);
  return {
    expected: `${quoted.slice(0, -1).join(", ")} or ${quoted.at(-1)}`,
    read: (value) => options.find((option) => option === value),
  };
}

/** Every key of the config file. */
const RULES = {
  branch: line,
  tag_prefix: lineOrEmpty,
  "publish.registry": oneOf("npm", "none"),
  "publish.access": oneOf("public", "restricted"),
  "publish.provenance": flag,
  "publish.package_manager": oneOf("bun", "npm", "pnpm"),
  "notes.command": command,
  "notes.timeout": notesTimeout,
  "notes.max_bytes": notesBytes,
  "notes.groups.breaking": line,
  "notes.groups.feat": line,
  "notes.groups.fix": line,
  "notes.groups.perf": line,
  "notes.groups.revert": line,
};

const TABLES = ["publish", "notes", "notes.groups"];

export type SettingKey = keyof typeof RULES;

export const SETTING_KEYS = Object.keys(RULES) as SettingKey[];

type Values = {
  [K in SettingKey]: (typeof RULES)[K] extends Rule<infer T> ? T : never;
};

/** The settings that one source gives, such as the config file. */
export type PartialSettings = Partial<Values>;

const DEFAULTS = {
  tag_prefix: "v",
  "publish.registry": "npm",
  "publish.access": "public",
  "publish.provenance": true,
  "notes.timeout": 5 * 60_000,
  "notes.max_bytes": MAX_NOTES_BYTES,
  "notes.groups.breaking": "Breaking Changes",
  "notes.groups.feat": "Features",
  "notes.groups.fix": "Bug Fixes",
  "notes.groups.perf": "Performance",
  "notes.groups.revert": "Reverts",
} as const satisfies PartialSettings;

/** The settings a command runs with. A key without a default can be missing. */
export type Settings = PartialSettings & Pick<Values, keyof typeof DEFAULTS>;

export interface ReadResult {
  settings: PartialSettings;
  /** One sentence for each invalid key or value, safe to print. */
  problems: string[];
}

/** Fills the gaps with the defaults. A later source wins over an earlier one. */
export function withDefaults(...sources: PartialSettings[]): Settings {
  return Object.assign({}, DEFAULTS, ...sources);
}

/** Checks the parsed content of a config file. */
export function readSettings(file: object): ReadResult {
  const settings: Record<string, unknown> = {};
  const problems: string[] = [];

  function visit(table: object, parent: string) {
    for (const [name, value] of Object.entries(table)) {
      // Quoting keeps a name that contains a dot from looking like a path.
      const path =
        parent + (/^[\w-]+$/.test(name) ? name : JSON.stringify(name));
      if (TABLES.includes(path)) {
        if (isTable(value)) visit(value, `${path}.`);
        else problems.push(mustBe(path, "a table", value));
      } else if (Object.hasOwn(RULES, path)) {
        const rule: Rule<unknown> = RULES[path as SettingKey];
        const setting = rule.read(value);
        if (setting === undefined)
          problems.push(mustBe(path, rule.expected, value));
        else settings[path] = setting;
      } else {
        problems.push(
          `Unknown key \`${printable(path)}\`. Did you mean \`${closestKey(path)}\`?`,
        );
      }
    }
  }

  visit(file, "");
  return { settings, problems };
}

/** Checks a value given with a flag against the rule of the key it sets. */
export function readFlagSetting(
  name: string,
  key: SettingKey,
  value: unknown,
): ReadResult {
  const rule: Rule<unknown> = RULES[key];
  const setting = rule.read(value);
  return setting === undefined
    ? { settings: {}, problems: [mustBe(name, rule.expected, value)] }
    : { settings: { [key]: setting }, problems: [] };
}

function isLine(value: unknown): value is string {
  return typeof value === "string" && !/\p{Cc}/u.test(value);
}

/** Dates and times are objects too, but not tables. */
function isTable(value: unknown): value is object {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function mustBe(name: string, expected: string, value: unknown): string {
  let found = String(value);
  if (isTable(value)) found = "a table";
  else if (typeof value === "string" || Array.isArray(value))
    found = JSON.stringify(value);
  return `\`${name}\` must be ${expected}, but is ${printable(found)}.`;
}

function closestKey(unknown: string): string {
  const lastPart = (path: string) => path.slice(path.lastIndexOf(".") + 1);
  // A right name in the wrong table is as close as a path with one typo.
  const distanceTo = (known: string) =>
    Math.min(
      distance(unknown, known),
      distance(lastPart(unknown), lastPart(known)) + 1,
    );
  return [...SETTING_KEYS, ...TABLES].reduce((closest, known) =>
    distanceTo(known) < distanceTo(closest) ? known : closest,
  );
}

/** How many characters to add, remove or replace to turn `a` into `b`, ignoring case. */
function distance(a: string, b: string): number {
  const target = [...b.toLowerCase()];
  let row = [0, ...target.map((_, i) => i + 1)];
  for (const char of a.toLowerCase()) {
    let left = (row[0] as number) + 1;
    const next = [left];
    for (const [i, wanted] of target.entries()) {
      left = Math.min(
        left + 1,
        (row[i + 1] as number) + 1,
        (row[i] as number) + (char === wanted ? 0 : 1),
      );
      next.push(left);
    }
    row = next;
  }
  return row.at(-1) as number;
}
