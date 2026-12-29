import { expect, test } from "bun:test";
import { reason, withoutLogin } from "../../src/core/text.ts";

for (const [name, error, text] of [
  ["one line", new Error("no such file"), "no such file"],
  [
    "lines that could pose as commands",
    new Error("fatal: x\n::error::y\r\n##[error]z\n"),
    "fatal: x ::error::y ## [error]z",
  ],
  ["what is not an error", "stopped", "stopped"],
] as const) {
  test(`the reason of an error: ${name}`, () => {
    expect(reason(error)).toBe(text);
  });
}

for (const [address, shown] of [
  ["https://me:secret@example.com/npm", "https://example.com/npm"],
  ["//me@example.com/npm", "//example.com/npm"],
  ["https://example.com/a//b@c", "https://example.com/a//b@c"],
  ["npm", "npm"],
] as const) {
  test(`${address} is shown as ${shown}`, () => {
    expect(withoutLogin(address)).toBe(shown);
  });
}
