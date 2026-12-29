import { expect, test } from "bun:test";
import { readPackage } from "../../src/core/package.ts";

for (const name of ["pkg", "@octo/cat", "@o-1/c.a_t", "JSONStream"]) {
  test(`accepts the package ${name}`, () => {
    expect(readPackage({ name, private: false })).toEqual({ name });
  });
}

for (const [name, content, problem] of [
  ["no name", {}, "has no `name`"],
  ["an empty name", { name: "" }, "has no `name`"],
  ["private", { name: "pkg", private: true }, "`private: true`"],
  ["not a table", [], "has no `name`"],
  ["null", null, "has no `name`"],
  ["a path as name", { name: "../secret" }, "is not a valid package name"],
  ["dots as name", { name: ".." }, "is not a valid package name"],
] as const) {
  test(`refuses a package.json that is or has: ${name}`, () => {
    expect(readPackage(content)).toEqual({
      problem: expect.stringContaining(problem),
    });
  });
}

test("a name cannot control the terminal or the CI log", () => {
  const { problem } = readPackage({ name: "a\n##[error]\u001b[31m" }) as {
    problem: string;
  };
  expect(problem).not.toMatch(/\p{Cc}|##\[/u);
});
