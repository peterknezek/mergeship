import { expect, test } from "bun:test";
import { parse } from "../../src/core/commit.ts";
import { asMarkdown } from "../../src/core/markdown.ts";
import { defaultNotes } from "../../src/core/notes.ts";
import { MAX_NOTES_BYTES, withDefaults } from "../../src/core/settings.ts";

const COMPARE = "https://github.com/owner/repo/compare/v1.2.4...v2.0.0";

/** Commit n of the list, counted from 0, has a SHA of only that digit. */
function notes(
  messages: (string | [message: string, login: string])[],
  {
    compareUrl,
    settings = {},
  }: {
    compareUrl?: string;
    settings?: Parameters<typeof withDefaults>[0];
  } = {},
): string {
  const commits = messages.map((entry, n) => {
    const [message, login] = typeof entry === "string" ? [entry] : entry;
    const sha = String(n % 10).repeat(40);
    return { ...parse({ sha, message }), ...(login && { login }) };
  });
  return defaultNotes(commits, {
    headings: withDefaults(settings),
    compareUrl,
  });
}

test("the example of the guide", () => {
  expect(
    notes(
      [
        ["feat(glob): add glob support (#42)", "octocat"],
        ["fix: handle empty mock folder (#44)", "hubot"],
        [
          "feat(api)!: remove v1 handlers (#51)\n\nBREAKING CHANGE: Named exports are no longer picked up. Move handlers to the default export.",
          "octocat",
        ],
        "docs: update readme",
      ],
      { compareUrl: COMPARE },
    ),
  ).toMatchInlineSnapshot(`
    "## Breaking Changes

    - **api:** remove v1 handlers (#51) (2222222) by @octocat
      Named exports are no longer picked up. Move handlers to the default export.

    ## Features

    - **api:** remove v1 handlers (#51) (2222222) by @octocat
    - **glob:** add glob support (#42) (0000000) by @octocat

    ## Bug Fixes

    - handle empty mock folder (#44) (1111111) by @hubot

    **Full Changelog**: https://github.com/owner/repo/compare/v1.2.4...v2.0.0
    "
  `);
});

test("all groups, in their fixed order", () => {
  expect(
    notes([
      'Revert "feat: released (#7)" (#8)',
      "revert(api): feat: also released",
      "perf: faster",
      "fix: b",
      "feat: c",
      "chore!: drop node 18",
      "Update stuff",
      "ci: d",
    ]),
  ).toMatchInlineSnapshot(`
    "## Breaking Changes

    - drop node 18 (5555555)

    ## Features

    - c (4444444)

    ## Bug Fixes

    - b (3333333)

    ## Performance

    - faster (2222222)

    ## Reverts

    - Revert "feat: released (#7)" (#8) (0000000)
    - **api:** feat: also released (1111111)
    "
  `);
});

test("within a group: without a scope first, then by scope, then oldest first", () => {
  expect(
    notes(["fix(b): 0", "fix(a): 1", "fix: 2", "fix(b): 3", "fix(a): 4"]),
  ).toMatchInlineSnapshot(`
    "## Bug Fixes

    - 2 (2222222)
    - **a:** 1 (1111111)
    - **a:** 4 (4444444)
    - **b:** 0 (0000000)
    - **b:** 3 (3333333)
    "
  `);
});

test("headings come from the settings", () => {
  const settings = { "notes.groups.feat": "New" };
  expect(notes(["feat: a"], { settings })).toBe("## New\n\n- a (0000000)\n");
});

test("a breaking change note keeps its paragraphs, lists and code", () => {
  expect(
    notes([
      [
        "feat!: a",
        "",
        "BREAKING CHANGE: use the new import",
        "- not `<Old>`",
        "  * # no heading",
        "```ts",
        "  import { a } from <b>;",
        "   ```",
        "",
        "BREAKING CHANGE: and <this>",
      ].join("\n"),
      "fix: b",
    ]),
  ).toMatchInlineSnapshot(`
    "## Breaking Changes

    - a (0000000)
      use the new import
      - not \`<Old>\`
      * \\# no heading
      \`\`\`ts
        import { a } from <b>;
      \`\`\`

      and &lt;this>

    ## Features

    - a (0000000)

    ## Bug Fixes

    - b (1111111)
    "
  `);
});

// What the author wrote, and how it must look in Markdown to be shown as exactly that.
const escapes: [string, string][] = [
  ["plain `<code>` and **bold** [link](https://a.b) #42", "same"],
  ["a <!-- b", "a &lt;!-- b"],
  ["<details>", "&lt;details>"],
  ["``a ` <b>`` <c>", "``a ` <b>`` &lt;c>"],
  // An escaped backtick opens no code, so the tag would count.
  ["\\`<b>`", "\\`&lt;b>\\`"],
  ["\\<b>", "\\<b>"],
  // It could pair with a backtick further on, and turn the code there inside out.
  ["one ` alone", "one \\` alone"],
  ["``` two `` b", "\\`\\`\\` two \\`\\` b"],
  // Would define what [a] links to in all the notes, and disappear.
  ["[a]: https://evil.example", "[a]\\: https://evil.example"],
  ["# a", "\\# a"],
  ["#42 a", "same"],
  ["> a", "\\> a"],
  ["~~~", "\\~~~"],
  ["---", "\\---"],
  ["===", "\\==="],
  ["--flag is new", "same"],
  ["a\rb\x1b[31m\tc", "a b[31m c"],
  ["ends with \\", "same"],
];
for (const [text, markdown] of escapes) {
  test(`as Markdown: ${JSON.stringify(text)}`, () => {
    expect(asMarkdown(text)).toBe(markdown === "same" ? text : markdown);
  });
}

for (const [subject, shown] of [
  ["- a", "\\- a"],
  ["* a", "\\* a"],
  ["1. a", "1\\. a"],
  ["     a", "a"],
  // One space only, or the note under it would not belong to the item.
  ["\t \x1b", ""],
  ["**a** b", "**a** b"],
] as const) {
  test(`a subject starts no list or code of its own: "${subject}"`, () => {
    expect(notes([`fix: ${subject}`])).toBe(
      `## Bug Fixes\n\n- ${shown && `${shown} `}(0000000)\n`,
    );
  });
}

test("no commit can add a line outside its own list item", () => {
  const evil = [
    "x",
    "## Features",
    "</li></ul><h1>",
    "```",
    "<!--",
    "[a]: b",
  ].join("\n");
  const text = notes([
    `feat(<a>\`)!: c\r## Bug Fixes\n\nBREAKING CHANGE: ${evil}`,
    "fix: d",
  ]);
  const headings = text.split(/[\r\n]/).filter((line) => /^\S/.test(line));
  expect(headings).toEqual([
    "## Breaking Changes",
    "- **&lt;a>\\`:** c ## Bug Fixes (0000000)",
    "## Features",
    "- **&lt;a>\\`:** c ## Bug Fixes (0000000)",
    "## Bug Fixes",
    "- d (1111111)",
  ]);
  expect(text).not.toMatch(/<|^ +#/m);
});

test("notes too long for GitHub leave out whole entries, and say how many", () => {
  const text = notes(
    [
      ...Array.from({ length: 3000 }, (_, i) => `fix: ${i} ${"é".repeat(30)}`),
      `perf!: a\n\nBREAKING CHANGE: ${"b".repeat(MAX_NOTES_BYTES)}`,
    ],
    { compareUrl: COMPARE },
  );
  expect(Buffer.byteLength(text)).toBeLessThanOrEqual(MAX_NOTES_BYTES);
  expect(Buffer.byteLength(text)).toBeGreaterThan(MAX_NOTES_BYTES * 0.95);
  const listed = text.match(/^- /gm)?.length ?? 0;
  const [, left] = /^(\d+) more entries do not fit here\.$/m.exec(text) ?? [];
  expect(listed + Number(left)).toBe(3002);
  expect(text).toEndWith(`\n\n**Full Changelog**: ${COMPARE}\n`);
});
