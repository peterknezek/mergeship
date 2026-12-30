import { describe, expect, test } from "bun:test";
import { commandNotes } from "../../src/core/command-notes.ts";

const AUTHORS = ["Hubot", "renovate[bot]"];
const MAX_BYTES = 100_000;
/** An invisible character, for places where backticks could end up as text. */
const Z = "\u200b";

const read = (text: string, maxBytes = MAX_BYTES) =>
  commandNotes(text, { authors: AUTHORS, maxBytes });

function clean(text: string): string {
  const result = read(text);
  if ("problem" in result) throw new Error(result.problem);
  return result.notes.replace(/\n$/, "");
}

const table = (name: string, cases: [text: string, expected: string][]) =>
  describe(name, () => {
    for (const [text, expected] of cases)
      test(JSON.stringify(text), () => expect(clean(text)).toBe(expected));
  });
const unchanged = (name: string, texts: string[]) =>
  table(
    name,
    texts.map((text) => [text, text]),
  );

table("mentions are wrapped", [
  ["Thanks @octocat!", "Thanks `@octocat`!"],
  ["@octocat, @Octo-Cat.", "`@octocat`, `@Octo-Cat`."],
  ["(@octocat) **@octocat**", "(`@octocat`) **`@octocat`**"],
  ["_@octocat_ é@octocat", "_`@octocat`_ é`@octocat`"],
  ["@octo_corp @@octocat", "`@octo_corp` @`@octocat`"],
  ["[@octocat](https://x)", "[`@octocat`](https://x)"],
  ["| @octocat | `a` |", "| `@octocat` | `a` |"],
  ["@everyone @dependabot[bot]", "`@everyone` `@dependabot[bot]`"],
  ["`a` @octocat", "`a` `@octocat`"],
  ["a\r\n@octocat\r@octocat", "a\n`@octocat`\n`@octocat`"],
]);

table("team mentions are always wrapped", [
  ["@octo/cats.", "`@octo/cats`."],
  ["@hubot/cats", "`@hubot/cats`"],
  ["@octo/lib.js", "`@octo/lib.js`"],
  ["@hubot/", "`@hubot`/"],
]);

unchanged("authors of the plan stay mentioned", [
  "by @hubot",
  "by @HUBOT.",
  "_@hubot_",
  "@renovate[bot]",
]);

table("a login that only starts like an author is not one", [
  ["@hubot-x @hubot_x", "`@hubot-x` `@hubot_x`"],
  ["@hubot[bot] @renovate", "`@hubot[bot]` `@renovate`"],
  ["@hubot\\-x @hubot\\_x", "`@hubot`\\-x `@hubot`\\_x"],
  ["@hubot&#45;x @hubot_&#97;", "`@hubot`&#45;x `@hubot`_&#97;"],
]);

unchanged("other uses of @ stay", [
  "a@octocat.com",
  "a @ b, @-x, @",
  "@**octocat**",
]);

table("an address keeps working", [
  ["https://npmjs.com/package/@a/b", "https://npmjs.com/package/%40a/b"],
  ["[a](http://x/@octocat)", "[a](http://x/%40octocat)"],
]);

table("an encoded mention is one too", [
  ["&#64;octocat", "`@octocat`"],
  ["&#0064;octocat &#X0040;octocat", "`@octocat` `@octocat`"],
  ["&commat;octocat &#64octocat", "`@octocat` `@octocat`"],
  ["@&#111;ctocat", `@${Z}&#111;ctocat`],
  ["&#640; &amp;#64;octocat", "&#640; &amp;#64;octocat"],
]);

unchanged("code stays as it is", [
  "Run `npm i @octo/cats`.",
  "``a ` @octocat``",
  "`<!-- a -->` and `<script>`",
  "`&#64;octocat`",
  "```sh\nnpm i @octo/cats\n\n<!-- a -->\n```",
  "~~~\n@octocat <script>\n~~~",
  "a\n```\n@octocat\n````  \nb",
  "- a\n  ```\n  @octocat\n\n  ```",
  "- a\n\n    ```\n    @octocat\n    ```",
  "<details>\n\n```\n@octocat\n```\n\n</details>",
]);

// In each of these, GitHub shows the mention outside code, or could.
table("what only looks like code is not trusted", [
  ["`a @octocat", `\`a @${Z}octocat`],
  ["`a `@octocat``", `\`a \`@${Z}octocat\`\``],
  ["a ` b\nc ` @octocat `", `a \` b\nc \` @${Z}octocat \``],
  ["\\`@octocat`", `\\\`@${Z}octocat\``],
  ["\\@octocat", `\\@${Z}octocat`],
  ["@octocat`a`", `@${Z}octocat\`a\``],
  ["| ` | @octocat ` |", `| \` | @${Z}octocat \` |`],
  ['<a b="`">@octocat`</a>', `<a b="\`">@${Z}octocat\`</a>`],
  ["<div>\n`@octocat`\n</div>", `<div>\n\`@${Z}octocat\`\n</div>`],
  [
    "<div>\n```\n@octocat\n```\n</div>",
    `<div>\n\`\`\`\n@${Z}octocat\n\`\`\`\n</div>`,
  ],
  [
    "<pre>\n\n```\n@octocat\n```\n</pre>",
    `<pre>\n\n\`\`\`\n@${Z}octocat\n\`\`\`\n</pre>`,
  ],
  ["- ```\n@octocat\n```", `- \`\`\`\n@${Z}octocat\n\`\`\``],
  ["> ~~~\n@octocat\n~~~", `> ~~~\n@${Z}octocat\n~~~`],
  ["- a\n  ```\n@octocat\n  ```", `- a\n  \`\`\`\n@${Z}octocat\n  \`\`\``],
  [
    "a ``` b\n    ```\n    @octocat\n    ```",
    `a \`\`\` b\n    \`\`\`\n    @${Z}octocat\n    \`\`\``,
  ],
  ["```\n    ```\n@octocat\n```", `\`\`\`\n    \`\`\`\n@${Z}octocat\n\`\`\``],
  ["```\n@octocat", `\`\`\`\n@${Z}octocat`],
  ["- ```\n\n@octocat", `- \`\`\`\n\n@${Z}octocat`],
]);

table("comments are removed", [
  ["a <!-- b --> c", "a  c"],
  ["a <!-- b\n\n@octocat\n--> c", "a  c"],
  ["a <!-- b", "a"],
  ["a <!--> b --> c", "a  c"],
  ["a <!-- b --!> @octocat", "a  `@octocat`"],
  ["a <!-- b --!> c --> d", "a  c --> d"],
  ["a <!-- b <!-- c --> d --> e", "a  d --> e"],
  ["a <?b?> <!DOCTYPE c> <![CDATA[d]]>e", "a   e"],
  ["a <! b", "a  b"],
  ["`a` <!-- b\n\n```\nc\n``` --> d", "`a`  d"],
  ["<!-- a -->\n```\n<!-- b -->\n```", "\n```\n<!-- b -->\n```"],
]);

table("scripts are removed", [
  ["a <script>b</script> c", "a  c"],
  ['a <ScRiPt\nsrc="b">c\n\nd</sCrIpT\n> e', "a  e"],
  ["a <script/>b</script foo> c", "a  c"],
  ["a <script>b", "a"],
  ["a <script>b</script", "a"],
  ["a <script", "a"],
  ["a </script> b </SCRIPT", "a  b"],
  ["<scripted> <my-script>", "<scripted> <my-script>"],
  ["&lt;script&gt;", "&lt;script&gt;"],
  [
    "<details><summary>a</summary></details>",
    "<details><summary>a</summary></details>",
  ],
]);

table("nothing dangerous appears when something is removed", [
  ["a <scr<script>b</script>ipt>c</script> d", "a  d"],
  ["a <!<!-- b -->-- c --> d", "a -- c --> d"],
  ["a <<!-- b -->!-- c --> d", "a  d"],
  ["a <scr\0ipt>b</script> c", "a  c"],
  ["a <\x07!-- b --> c", "a  c"],
  ["@<!-- a -->octocat", "`@octocat`"],
  ["@octo@cat@dog a@octo@cat", `\`@octo\`@${Z}cat@${Z}dog a@octo@cat`],
  ["@hubot<!-- a -->-x", "`@hubot-x`"],
  ["@\x1boctocat @octo\x7fcat", "`@octocat` `@octocat`"],
  ["`<!-- a -->`<!-- b -->` @octocat `", "`<!-- a -->`` @octocat `"],
]);

test("markup hidden in markup without end is refused", () => {
  const text = `${"<!-- a -->".repeat(1000)}b`;
  expect(read(text)).toEqual({
    problem: "have too many HTML comments or scripts",
  });
});

test.each(["", " \n\t\n", "\0", "\ufeff"])("%j is empty", (text) => {
  expect(read(text)).toEqual({ problem: "are empty" });
});

test.each(["<!-- a -->", " <script>a", "<script></script>\n"])(
  "%j has nothing left",
  (text) => {
    expect(read(text)).toEqual({
      problem: "are empty without their HTML comments and scripts",
    });
  },
);

test("the size counts bytes, before and after mentions are wrapped", () => {
  const tooLong = { problem: "are longer than the allowed 9 bytes" };
  expect(read("äääa\n\n", 9)).toEqual({ notes: "äääa\n" });
  expect(read("ääääaa", 9)).toEqual(tooLong);
  expect(read("@abcdefg", 9)).toEqual(tooLong);
});

test("a lot of the same is read quickly", () => {
  for (const part of ["`a` ", "@a ", "<!-- a -->", "`` ` ", "/@a", "<!"]) {
    const started = performance.now();
    read(part.repeat(MAX_BYTES / part.length));
    expect(performance.now() - started).toBeLessThan(2000);
  }
});

test("whatever is combined, a Markdown renderer shows no mention and no hidden markup", () => {
  const parts = [
    ..."`|<>-\\\n\n  *_/~",
    ..."@octocat |@octocat|@hubot|``|```|~~~|\n```\n|\n    |- |> |<div>|</div>\n|<a b='|'>|<pre>|<!--|-->|<script>|</script>|<scr|ipt>|&#64;|octocat|&#111;|https://x/|x|\0|<b>|\n\n|1. |[^1]: |[a]: ".split(
      /(?<!\n)\|/,
    ),
  ];
  // A fixed sequence, so that a failure can be repeated.
  let state = 1;
  const random = (below: number) => {
    state = (state * 48271) % 2147483647;
    return state % below;
  };
  for (let round = 0; round < 20_000; round++) {
    const text = Array.from(
      { length: 2 + random(14) },
      () => parts[random(parts.length)],
    ).join("");
    const result = read(text);
    if ("problem" in result) continue;
    const found = visible(result.notes).filter((shown) =>
      /(?<![\w`])@(?!hubot(?!_*[a-z\d/-]))[a-z\d]/i.test(shown),
    );
    expect({ text, notes: result.notes, found }).toMatchObject({ found: [] });
  }
});

/** The pieces of text outside code, the way a reader sees them. */
function visible(markdown: string): string[] {
  const html = Bun.markdown.html(markdown, { tables: true });
  expect(html.replace(/<(pre|code)\b[\s\S]*?<\/\1>/g, "")).not.toMatch(
    /<!|<script/i,
  );
  const shown: string[] = [];
  let code = 0;
  for (const [piece] of html.matchAll(/<\/?[a-z][^>]*>|[^<]+|</gi)) {
    if (/^<(pre|code)\b/i.test(piece)) code++;
    else if (/^<\/(pre|code)\b/i.test(piece)) code--;
    else if (!piece.startsWith("<") && code <= 0)
      shown.push(piece.replace(/&#0*64;?/g, "@").replace(/&#111;/g, "o"));
  }
  return shown;
}
