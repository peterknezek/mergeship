import { expect, test } from "bun:test";
import { parse } from "../../src/core/commit.ts";

const parseMessage = (message: string) => parse({ sha: "abc", message });

test("a conventional header gives type, scope and subject", () => {
  expect(parseMessage("fix(parser): handle empty folder (#42)")).toEqual({
    sha: "abc",
    header: "fix(parser): handle empty folder (#42)",
    conventional: true,
    type: "fix",
    scope: "parser",
    subject: "handle empty folder (#42)",
    breaking: false,
  });
});

for (const header of [
  "feat(api)!: remove v1 handlers",
  "chore!: drop Node 18",
]) {
  test(`breaking: ${header}`, () => {
    expect(parseMessage(header).breaking).toBe(true);
  });
}

for (const header of [
  "Merge pull request #12 from user/branch",
  "Feat: add thing",
  "feat:add thing",
  "feat: ",
  "update stuff",
  "",
]) {
  test(`not conventional: ${JSON.stringify(header)}`, () => {
    expect(parseMessage(header)).toEqual({
      sha: "abc",
      header,
      conventional: false,
      subject: header,
      breaking: false,
    });
  });
}

test("an unusual line separator does not hide a release", () => {
  expect(parseMessage("feat: a\u2028b").type).toBe("feat");
});

test("only the first line is the header", () => {
  const commit = parseMessage(
    "docs: list changes\r\n\r\n* feat: something\r\n",
  );
  expect(commit.header).toBe("docs: list changes");
  expect(commit.type).toBe("docs");
});
