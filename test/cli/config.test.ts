import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeship, repo, tempFolder } from "./helpers.ts";

/** A repository where the tag prefix decides the next version. */
function project(config?: string) {
  const project = repo()
    .commit("feat: a")
    .tag("v1.0.0")
    .tag("file-2.0.0")
    .tag("flag-3.0.0")
    .commit("fix: b");
  if (config !== undefined)
    writeFileSync(join(project.path, "mergeship.toml"), config);
  return project;
}

test("a flag wins over the config file, which wins over the default", () => {
  expect(project().plan().stdout).toBe("1.0.1\n");
  const configured = project('tag_prefix = "file-"');
  expect(configured.plan().stdout).toBe("2.0.1\n");
  expect(configured.plan("--tag-prefix", "flag-").stdout).toBe("3.0.1\n");
});

test("an empty config file changes nothing", () => {
  expect(project("").plan().stdout).toBe("1.0.1\n");
});

test("the config file is read from the folder given with --cwd", () => {
  const { path } = project('tag_prefix = "file-"');
  const result = mergeship(tempFolder(), "plan", "--dry-run", "--cwd", path);
  expect(result.stdout).toBe("2.0.1\n");
});

test("a run from a subfolder reads the config file in the repository root", () => {
  const { path } = project('tag_prefix = "file-"');
  const inner = join(path, "src", "inner");
  mkdirSync(inner, { recursive: true });
  expect(mergeship(inner, "plan", "--dry-run").stdout).toBe("2.0.1\n");
  const fromCwd = ["plan", "--dry-run", "--cwd", inner];
  expect(mergeship(tempFolder(), ...fromCwd).stdout).toBe("2.0.1\n");
});

test("--config reads another file, found from the current folder", () => {
  const { path } = project('tag_prefix = "flag-"');
  const elsewhere = tempFolder();
  writeFileSync(join(elsewhere, "other.toml"), 'tag_prefix = "file-"');
  const result = mergeship(
    elsewhere,
    "plan",
    "--dry-run",
    "--cwd",
    path,
    "--config",
    "other.toml",
  );
  expect(result.stdout).toBe("2.0.1\n");
});

for (const [name, config, message] of [
  [
    "an unknown key",
    'tag_prefx = "v"',
    "Unknown key `tag_prefx`. Did you mean `tag_prefix`?",
  ],
  [
    "a wrong type in a key that plan does not use",
    '[publish]\nprovenance = "yes"',
    '`publish.provenance` must be true or false, but is "yes".',
  ],
  ["broken TOML", "tag_prefix = v", "mergeship.toml is not valid TOML"],
] as const) {
  test(`refuses a config file with ${name}`, () => {
    const result = project(config).plan();
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("mergeship.toml");
    expect(result.stderr).toContain(message);
    expect(result.stderr).toContain("Nothing was changed.");
  });
}

test("refuses a file named with --config that does not exist", () => {
  const result = project().plan("--config", "no-such.toml");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("no-such.toml");
  expect(result.stderr).toContain("does not exist");
});

test("refuses a config file that cannot be read", () => {
  const broken = project();
  mkdirSync(join(broken.path, "mergeship.toml"));
  const result = broken.plan();
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("cannot be read");
});

test("a flag follows the same rules as the config key", () => {
  const result = project().plan("--tag-prefix", "a\nb");
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("`--tag-prefix` must be one line of text");
});

test("help and --version work next to a broken config file", () => {
  const { path } = project("nonsense");
  expect(mergeship(path, "help").exitCode).toBe(0);
  expect(mergeship(path, "--version").exitCode).toBe(0);
});
