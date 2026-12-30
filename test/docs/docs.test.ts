import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { ExitCode } from "../../src/commands/errors.ts";
import {
  readSettings,
  SETTING_KEYS,
  withDefaults,
} from "../../src/core/settings.ts";
import { readAction } from "../action/running.ts";
import { mergeship, tempFolder } from "../cli/helpers.ts";

// Compares the tables in the docs with the code, so that they cannot drift apart.

const ROOT = resolve(import.meta.dir, "../..");
// Git on Windows can check files out with other line ends.
const read = (path: string) =>
  readFileSync(join(ROOT, path), "utf8").replaceAll("\r\n", "\n");
const README = "README.md";
const GUIDE = "doc/mergeship implementation guide.md";
const PAGES = [
  README,
  "SECURITY.md",
  "CONTRIBUTING.md",
  "docs/migrating-from-semantic-release.md",
];
const ACTIONS = ["plan", "publish", "finalize"];

/** The text under a heading, up to the next one of the same or a higher level. */
function section(page: string, heading: string): string {
  const level = heading.indexOf(" ");
  const lines = read(page).split("\n");
  const start = lines.indexOf(heading);
  if (start === -1) throw new Error(`${page} has no "${heading}".`);
  let code = false;
  const end = lines.findIndex((line, i) => {
    if (i <= start) return false;
    if (line.startsWith("```")) code = !code;
    return !code && new RegExp(`^#{1,${level}} `).test(line);
  });
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

/** The rows of the tables whose first column has this title. */
function rows(text: string, title: string): string[][] {
  const found: string[][] = [];
  let inside = false;
  for (const line of text.split("\n")) {
    const cells = line
      .split("|")
      .slice(1, -1)
      .map((cell) => cell.trim());
    if (cells.length === 0) inside = false;
    else if (cells[0] === title) inside = true;
    else if (inside && !cells[0]?.startsWith("---")) found.push(cells);
  }
  return found;
}

/** The names in backticks in the first column. */
const names = (text: string, title: string) =>
  rows(text, title).flatMap(([first = ""]) =>
    [...first.matchAll(/`([^`]+)`/g)].map(([, name]) => name as string),
  );

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

const blocks = (page: string, language: string) =>
  [
    ...read(page).matchAll(
      new RegExp(`^\`\`\`${language}\\n([\\s\\S]*?)^\`\`\``, "gm"),
    ),
  ].map(([, block]) => block as string);

/** The names of the flags, or the usages of the commands, in a part of a help text. */
function helpRows(topic: string[], title: string): string[] {
  const { stdout } = mergeship(tempFolder(), "help", ...topic);
  const [, part = ""] = stdout.split(`${title}\n`);
  const [list = ""] = part.split("\n\n");
  // A long usage leaves only one space before its description.
  return list
    .trimEnd()
    .split("\n")
    .map(
      (line) =>
        /^ {2}((?:-h, )?--[\w-]+(?: <\w+>)?|.*?(?= {2}))/.exec(line)?.[1] ??
        line,
    );
}

const flagNames = (texts: string[]) =>
  sorted(texts.flatMap((text) => text.match(/--[a-z][\w-]*/g) ?? []));

for (const [page, everyCommand, ofCommand] of [
  [
    README,
    "#### Flags of every command",
    (name: string) => `#### Flags of \`${name}\``,
  ],
  [GUIDE, "#### Global", (name: string) => `#### \`${name}\``],
] as const) {
  describe(page, () => {
    test("commands", () => {
      const heading = page === README ? "### Command line" : "### Commands";
      expect(sorted(names(section(page, heading), "Command"))).toEqual(
        sorted(helpRows([], "Usage:")),
      );
    });

    test("flags", () => {
      const documented = (heading: string) =>
        flagNames(names(section(page, heading), "Flag"));
      expect(documented(everyCommand)).toEqual(
        flagNames(helpRows([], "Flags for every command:")),
      );
      for (const name of ACTIONS)
        expect(documented(ofCommand(name))).toEqual(
          flagNames(helpRows([name], "Flags:")),
        );
    });

    test("exit codes", () => {
      const codes = rows(section(page, "### Exit codes"), "Code");
      expect(codes.map(([code]) => Number(code))).toEqual([
        0,
        ...Object.values(ExitCode),
      ]);
    });

    test("config keys", () => {
      const heading = page === README ? "### Configuration" : "### Keys";
      const documented = names(section(page, heading), "Key").flatMap((key) =>
        key === "notes.groups.*"
          ? SETTING_KEYS.filter((known) => known.startsWith("notes.groups."))
          : [key],
      );
      expect(sorted(documented)).toEqual(sorted(SETTING_KEYS));
    });

    test("the example config has every key, and the defaults", () => {
      const example = blocks(page, "toml").find((block) =>
        block.includes("[notes.groups]"),
      ) as string;
      const parse = (text: string) => readSettings(Bun.TOML.parse(text));
      const { branch: _, ...defaults } = parse(example).settings;
      expect(withDefaults(defaults)).toEqual(withDefaults());
      const complete = parse(example.replace(/^# (?=\w+ = )/gm, ""));
      expect(complete.problems).toEqual([]);
      expect(sorted(Object.keys(complete.settings))).toEqual(
        sorted(SETTING_KEYS),
      );
    });

    test("environment variables", () => {
      const sources = readdirSync(join(ROOT, "src"), { recursive: true })
        .map(String)
        .filter((file) => file.endsWith(".ts"))
        .map((file) => read(join("src", file)));
      const used = sources.flatMap((source) =>
        [
          ...source.matchAll(
            /"([A-Z]+(?:_[A-Z]+)+)"|\benv\.([A-Z_]+)|\b(MERGESHIP_[A-Z]+):/g,
          ),
        ].map(([, quoted, field, given]) => quoted ?? field ?? given ?? ""),
      );
      const text = section(page, "### Environment variables");
      const documented = [...text.matchAll(/`([A-Z]+(?:_[A-Z]+)*)`/g)].map(
        ([, name]) => name as string,
      );
      // It is only masked, and users need not know it.
      const hidden = page === README ? ["GH_TOKEN"] : [];
      expect(sorted([...documented, ...hidden])).toEqual(sorted(used));
    });

    for (const name of ACTIONS)
      test(`inputs and outputs of ${name}`, () => {
        const { inputs, outputs = {} } = readAction(name);
        const heading = page === README ? "####" : "###";
        const text = section(page, `${heading} \`action/${name}\``);
        const [, line = ""] =
          /^Outputs: ((?:`[\w-]+`(?:, )?)+)/m.exec(text) ?? [];
        expect(
          sorted([
            ...names(text, "Output"),
            ...[...line.matchAll(/`([\w-]+)`/g)].map(([, name = ""]) => name),
          ]),
        ).toEqual(sorted(Object.keys(outputs)));

        const defaults = Object.fromEntries(
          rows(text, "Input").map(([input = "", value = ""]) => [
            input.replaceAll("`", ""),
            /^`(.*)`$/.exec(value)?.[1] ?? "none",
          ]),
        );
        // The guide describes this one once, for all actions.
        if (page === GUIDE) defaults["require-attestation"] = "false";
        expect(defaults).toEqual(
          Object.fromEntries(
            Object.entries(inputs).map(([input, value]) => [
              input,
              value.default ?? "none",
            ]),
          ),
        );
      });
  });
}

/** Every step in a snippet, whatever part of a workflow it shows. */
function steps(value: unknown): { uses: string; with?: object }[] {
  if (typeof value !== "object" || value === null) return [];
  const inner = Object.values(value).flatMap(steps);
  return "uses" in value ? [value as { uses: string }, ...inner] : inner;
}

for (const page of [...PAGES, GUIDE])
  test(`${page}: snippets use only inputs that exist`, () => {
    for (const block of blocks(page, "yaml"))
      for (const step of steps(Bun.YAML.parse(block))) {
        const [, name] = /^peterknezek\/mergeship\/(.*)@/.exec(step.uses) ?? [];
        if (name === undefined) continue;
        const { inputs } = readAction(name.replace("action/", ""));
        expect(Object.keys(inputs)).toEqual(
          expect.arrayContaining(Object.keys(step.with ?? {})),
        );
      }
  });

/** As GitHub makes them. */
const anchors = (page: string) =>
  [...read(page).matchAll(/^#+ (.+)$/gm)].map(([, heading = ""]) =>
    heading
      .toLowerCase()
      .replace(/[^\p{L}\p{N} _-]/gu, "")
      .replaceAll(" ", "-"),
  );

for (const page of PAGES)
  test(`${page}: links lead somewhere`, () => {
    const links = [...read(page).matchAll(/\]\((?!https:)([^)\s]+)\)/g)];
    const broken = links
      .map(([, link = ""]) => link)
      .filter((link) => {
        const [path = "", anchor] = decodeURIComponent(link).split("#");
        const target = path === "" ? page : join(dirname(page), path);
        return (
          !existsSync(join(ROOT, target)) ||
          (anchor !== undefined && !anchors(target).includes(anchor))
        );
      });
    expect(broken).toEqual([]);
  });
