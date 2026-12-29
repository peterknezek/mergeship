import { expect, test } from "bun:test";
import { mergeship, repo, tempFolder } from "./helpers.ts";

for (const [args, named] of [
  [[], "command"],
  [["release"], "release"],
  [["plan", "--dry-run", "--tag-prefx", "v"], "--tag-prefx"],
  [["plan", "--dry-run", "--cwd"], "--cwd"],
  [["plan", "--dry-run", "extra"], "extra"],
  [["release", "--version"], "release"],
  [["release", "--help"], "release"],
  [["help", "bogus"], "bogus"],
] as const) {
  test(`usage error: mergeship ${args.join(" ")}`, () => {
    const result = mergeship(tempFolder(), ...args);
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(named);
    expect(result.stderr).toContain("Nothing was changed.");
    expect(result.stderr).toContain("mergeship help");
  });
}

test("plan without --dry-run is refused until plan files exist", () => {
  const result = mergeship(repo().commit("feat: a").path, "plan");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("--dry-run");
});

test("help and --version succeed anywhere", () => {
  const help = mergeship(tempFolder(), "help");
  expect(help.exitCode).toBe(0);
  expect(help.stdout).toContain("mergeship plan --dry-run");
  const version = mergeship(tempFolder(), "--version");
  expect(version.exitCode).toBe(0);
  expect(version.stdout).toMatch(/^\d+\.\d+\.\d+\S*\n$/);
});
