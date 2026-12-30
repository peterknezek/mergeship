import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { COMPILED, mergeship, repo } from "./helpers.ts";

// Unless it is compiled, Bun itself reads both files before mergeship starts.
const testBinary = test.skipIf(!COMPILED);

testBinary("a project's .env is ignored", async () => {
  const project = repo().commit("feat: a");
  // git would look for the repository here if mergeship passed this on.
  await Bun.write(join(project.path, ".env"), "GIT_DIR=/from-dot-env\n");
  const result = mergeship(project.path, "plan", "--dry-run");
  expect(result.stderr).not.toContain("error:");
  expect(result.stdout).toBe("1.0.0\n");
});

testBinary("a preload in a project's bunfig.toml never runs", async () => {
  const project = repo().commit("feat: a");
  await Bun.write(
    join(project.path, "bunfig.toml"),
    'preload = ["./preload.ts"]\n',
  );
  await Bun.write(
    join(project.path, "preload.ts"),
    'require("node:fs").writeFileSync("preloaded", "");\n',
  );
  const result = mergeship(project.path, "plan", "--dry-run");
  expect(existsSync(join(project.path, "preloaded"))).toBe(false);
  expect(result.stdout).toBe("1.0.0\n");
});
