import { expect, test } from "bun:test";
import { authorLogins, pullRequestOf } from "../../src/core/pull-request.ts";

const pull = (number: unknown, fields = {}) => ({
  number,
  title: "t",
  body: "b",
  labels: [{ name: "l" }],
  html_url: "https://x",
  merged_at: "2026-12-29T14:00:00Z",
  ...fields,
});

for (const [name, pr, answer, found] of [
  ["the one named in the header", 2, [pull(1), pull(2)], 2],
  ["the first one if the header names another", 3, [pull(1), pull(2)], 1],
  ["the first one if the header names none", undefined, [pull(1)], 1],
  ["none that is not merged", 1, [pull(1, { merged_at: null })], undefined],
  ["none for a commit without any", 1, [], undefined],
  ["none that is no object", 1, [null, "1"], undefined],
  ["none with a wrong number", 1, [pull("1")], undefined],
  ["none without a title", 1, [pull(1, { title: 1 })], undefined],
  ["none without an address", 1, [pull(1, { html_url: null })], undefined],
] as [string, number | undefined, unknown[], number | undefined][]) {
  test(`the pull request of a commit is ${name}`, () => {
    const commit = pr === undefined ? {} : { pr };
    expect(pullRequestOf(commit, answer)?.number).toBe(found as number);
  });
}

test("a pull request can lack a body and labels", () => {
  const read = (fields: object) => pullRequestOf({}, [pull(1, fields)]);
  expect(read({})).toEqual({
    number: 1,
    title: "t",
    body: "b",
    labels: ["l"],
    url: "https://x",
  });
  expect(read({ body: null, labels: undefined })).toMatchObject({
    body: "",
    labels: [],
  });
  expect(read({ labels: [null, { name: 1 }, { name: "a" }] })?.labels).toEqual([
    "a",
  ]);
});

test("only a real login is an author", () => {
  const logins = ["octocat", "a_b", "x[bot]", "a b", "a\n# b", "", null];
  const commits = logins.map((login, i) => ({
    sha: String(i),
    author: { login },
  }));
  expect([
    ...authorLogins([...commits, { sha: "7", author: null }, null]),
  ]).toEqual([
    ["0", "octocat"],
    ["1", "a_b"],
    ["2", "x[bot]"],
  ]);
});
