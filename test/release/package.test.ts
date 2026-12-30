import { expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, resolve } from "node:path";
import { cleanEnv, tempFolder } from "../cli/helpers.ts";
import { isMissing } from "../cli/publishing.ts";

// What `bun run pack` makes of this project.

const ROOT = resolve(import.meta.dir, "../..");

/** A copy of what the package is made from, with the files that a release needs. */
function complete() {
  const path = tempFolder();
  for (const name of ["src", "scripts", "package.json"])
    cpSync(join(ROOT, name), join(path, name), { recursive: true });
  const manifest = JSON.parse(readFileSync(join(path, "package.json"), "utf8"));
  const write = (name: string, text: string) =>
    writeFileSync(join(path, name), text);
  write(
    "package.json",
    JSON.stringify({ ...manifest, version: "1.2.3", license: "ANY" }),
  );
  write("README.md", "# mergeship\n");
  write("LICENSE", "A license\n");
  return { path, manifest, write };
}

function run(cwd: string, command: string[], env = {}) {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, {
    cwd,
    env: { ...cleanEnv(), ...env },
  });
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
}

const pack = (cwd: string, env = {}) =>
  run(cwd, [process.execPath, "run", "pack"], env);

const TARBALL = join("dist", "mergeship-1.2.3.tgz");

test("the package holds the bundle, the README and the license, and nothing else", async () => {
  const { path } = complete();
  const { exitCode, stderr } = pack(path);
  expect(stderr).not.toContain("error:");
  expect(exitCode).toBe(0);
  const files = await new Bun.Archive(
    await Bun.file(join(path, TARBALL)).bytes(),
  ).files();
  expect([...files.keys()].sort()).toEqual([
    "package/LICENSE",
    "package/README.md",
    "package/dist/mergeship.js",
    "package/package.json",
  ]);
});

test.skipIf(isMissing("npm"))(
  "the installed package runs without the source",
  () => {
    const { path } = complete();
    expect(pack(path).exitCode).toBe(0);
    const project = tempFolder();
    const install = ["install", "--offline", "--no-audit", "--prefix", project];
    const npm = Bun.which("npm") ?? "npm";
    const installed = run(project, [npm, ...install, join(path, TARBALL)]);
    expect(installed.exitCode).toBe(0);
    const program = Bun.which("mergeship", {
      PATH: join(project, "node_modules/.bin"),
    });
    // Its first line looks for bun on the PATH.
    const PATH = [dirname(process.execPath), process.env.PATH].join(delimiter);
    const { stdout } = run(project, [program ?? "", "--version"], { PATH });
    expect(stdout).toBe("1.2.3\n");
  },
);

test("everything that is missing is named, and no package is made", () => {
  const { path, manifest, write } = complete();
  rmSync(join(path, "README.md"));
  rmSync(join(path, "LICENSE"));
  const { license: _, ...unlicensed } = manifest;
  write("package.json", JSON.stringify({ ...unlicensed, version: "1.2.3" }));
  const { exitCode, stderr } = pack(path);
  expect(exitCode).toBe(1);
  expect(stderr).toContain("There is no README.md.");
  expect(stderr).toContain("There is no LICENSE.");
  expect(stderr).toContain("package.json has no `license`.");
  expect(existsSync(join(path, "dist"))).toBe(false);
});

test("a file that does not belong in the package is refused", () => {
  const { path, write } = complete();
  // It goes into every package, whatever `files` says.
  write("LICENSE.old", "Another license\n");
  const { exitCode, stderr } = pack(path);
  expect(stderr).toContain("It would hold LICENSE.old");
  expect(exitCode).toBe(1);
  expect(existsSync(join(path, TARBALL))).toBe(false);
});

test("a package that names another repository is refused, as npm would", () => {
  const { path } = complete();
  const { exitCode, stderr } = pack(path, { GITHUB_REPOSITORY: "octo/cat" });
  expect(exitCode).toBe(1);
  expect(stderr).toContain("git+https://github.com/octo/cat.git");
});
