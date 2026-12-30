import { expect, test } from "bun:test";
import { isVersion, stampJson } from "../../src/core/stamp.ts";

const SHA = "a".repeat(40);
const both = { version: "1.3.0", gitHead: SHA };

for (const [name, before, after] of [
  [
    "two spaces and a last newline",
    '{\n  "name": "a",\n  "version": "0.0.0",\n  "gitHead": "old"\n}\n',
    `{\n  "name": "a",\n  "version": "1.3.0",\n  "gitHead": "${SHA}"\n}\n`,
  ],
  [
    "gitHead goes after the version, indented like it",
    '{\n\t"version" : "0.0.0",\n\t"files": [ "a","b" ]\n}',
    `{\n\t"version" : "1.3.0",\n\t"gitHead" : "${SHA}",\n\t"files": [ "a","b" ]\n}`,
  ],
  [
    "Windows line ends",
    '{\r\n    "version": "0.0.0"\r\n}\r\n',
    `{\r\n    "version": "1.3.0",\r\n    "gitHead": "${SHA}"\r\n}\r\n`,
  ],
  [
    "one line",
    '{"name":"a","version":"0.0.0","x":1}',
    `{"name":"a","version":"1.3.0","gitHead":"${SHA}","x":1}`,
  ],
  [
    "no version: both go after the first field",
    '{ "name": "a", "x": 1.50 }',
    `{ "name": "a", "version": "1.3.0", "gitHead": "${SHA}", "x": 1.50 }`,
  ],
  ["empty", "{}\n", `{"version": "1.3.0","gitHead": "${SHA}"}\n`],
  [
    "the same names deeper down and inside text stay",
    '{"x":{"version":"9","y":[{"gitHead":"8"}]},"z":"\\"version\\": {","version":"0"}',
    `{"x":{"version":"9","y":[{"gitHead":"8"}]},"z":"\\"version\\": {","version":"1.3.0","gitHead":"${SHA}"}`,
  ],
  [
    "a field that is there twice, or written with escapes",
    '{"version":"1","v\\u0065rsion":null,"gitHead":{"a":[1]}}',
    `{"version":"1.3.0","v\\u0065rsion":"1.3.0","gitHead":"${SHA}"}`,
  ],
] as const) {
  test(`stamps and keeps the formatting: ${name}`, () => {
    expect(stampJson(before, both)).toBe(after);
    expect(JSON.parse(after)).toMatchObject(both);
    expect(stampJson(after, both)).toBe(after);
  });
}

test("stamps only the version if that is all there is", () => {
  expect(stampJson('{"version": "0"}', { version: "1.0.0" })).toBe(
    '{"version": "1.0.0"}',
  );
});

for (const valid of ["1.3.0", "0.0.0", "1.0.0-beta.1", "1.0.0-0a+b.01"])
  test(`${valid} is a version`, () => expect(isVersion(valid)).toBe(true));

for (const invalid of [
  "",
  "v1.3.0",
  "1.3",
  "01.0.0",
  "1.0.0-01",
  "1.0.0\n",
  "latest",
])
  test(`${JSON.stringify(invalid)} is not a version`, () =>
    expect(isVersion(invalid)).toBe(false));
