import { expect, test } from "bun:test";
import { logLines } from "../../src/core/log-lines.ts";

function lines(...chunks: string[]): string[] {
  const shown: string[] = [];
  const output = logLines((lines) => shown.push(...lines));
  for (const chunk of chunks) output.write(chunk);
  output.end();
  return shown;
}

test.each([
  [["a\nb"], ["a", "b"]],
  [
    ["a", "b\r", "\nc\rd\n\n"],
    ["ab", "c", "d"],
  ],
  [["\x1b[31mred\x1b[0m \x1b]8;;http://x\x07link\x1b]8;;\x07"], ["red link"]],
  [["##[error]a ##\x1b[1m[error]b #\0#[c"], ["## [error]a ## [error]b ## [c"]],
  [[], []],
] as [string[], string[]][])("%j is shown as %j", (chunks, expected) => {
  expect(lines(...chunks)).toEqual(expected);
});

test("output without end does not fill the disk with logs", () => {
  const line = "a".repeat(9_999);
  const shown = lines(...Array(2_000).fill(`${line}\n`), "b");
  expect(shown).toHaveLength(1_001);
  expect(shown.slice(-2)).toEqual([line, "(the rest is left out)"]);
});

test("a very long line is cut only at a space, so that no token is split", () => {
  const word = "a".repeat(50_000);
  expect(lines(`${word} `, word, "b c\nd")).toEqual([word, `${word}b c`, "d"]);
});

test("a line that is too long and has no space is left out up to the next one", () => {
  const word = "a".repeat(50_000);
  const note = "(a very long word is left out)";
  expect(lines(word, word, word, "b c", "d\ne")).toEqual([note, "cd", "e"]);
  expect(lines(word, word, `${word}\nb`)).toEqual([note, "b"]);
  expect(lines(word, word)).toEqual([note]);
});
