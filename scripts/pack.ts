#!/usr/bin/env bun
/**
 * Makes the npm package of mergeship as dist/mergeship-<version>.tgz, and refuses one that is not
 * complete or holds anything else than these files.
 */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import manifest from "../package.json";

const FILES = ["LICENSE", "README.md", "dist/mergeship.js", "package.json"];
const ROOT = resolve(import.meta.dir, "..");

function fail(problems: string[]): never {
  console.error("error: The npm package was not made.");
  for (const problem of problems) console.error(`       ${problem}`);
  process.exit(1);
}

function run(...args: string[]): void {
  const { exitCode } = Bun.spawnSync([process.execPath, ...args], {
    cwd: ROOT,
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (exitCode !== 0) fail([`bun ${args.join(" ")} failed.`]);
}

function findProblems(): string[] {
  const { license, repository }: { license?: string; repository?: unknown } =
    manifest;
  const problems = ["README.md", "LICENSE"]
    .filter((name) => !existsSync(join(ROOT, name)))
    .map((name) => `There is no ${name}.`);
  if (!license) problems.push("package.json has no `license`.");
  // npm refuses a package with provenance if it names another repository.
  const { GITHUB_REPOSITORY: current } = process.env;
  const url = `git+https://github.com/${current}.git`;
  if (current && Object(repository).url !== url)
    problems.push(`package.json does not have the \`repository.url\` ${url}`);
  return problems;
}

const problems = findProblems();
if (problems.length > 0) fail(problems);

run("run", "bundle");
const tarball = join(ROOT, "dist", `mergeship-${manifest.version}.tgz`);
run("pm", "pack", "--filename", tarball);

const packed = await new Bun.Archive(await Bun.file(tarball).bytes()).files();
const names = [...packed.keys()].map((name) => name.replace("package/", ""));
const different = [
  ...FILES.filter((name) => !names.includes(name)).map(
    (name) => `It would lack ${name}.`,
  ),
  ...names
    .filter((name) => !FILES.includes(name))
    .map((name) => `It would hold ${name}, which does not belong in it.`),
];
if (different.length > 0) {
  await Bun.file(tarball).delete();
  fail(different);
}
