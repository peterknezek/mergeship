#!/usr/bin/env bun
/**
 * Builds the binaries of mergeship for one target:
 *
 *   dist/default/mergeship-<version>-<target>    ahead-of-time and trimmed
 *   dist/fallback/mergeship-<version>-<target>   plain compiled
 *
 * The names are the same, so a release ships either folder as it is. Each has a checksums.txt.
 */
import { mkdirSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { version } from "../package.json";

const TARGETS = [
  "linux-x64",
  "linux-arm64",
  "darwin-arm64",
  "darwin-x64",
  "windows-x64",
];

const BUILDS = {
  default: ["--aot", "--trim"],
  fallback: [],
};

// Without these a binary runs code from the bunfig.toml of the folder it runs in.
const ISOLATION = [
  "--no-compile-autoload-dotenv",
  "--no-compile-autoload-bunfig",
];

const HOST = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;
const ROOT = resolve(import.meta.dir, "..");

const USAGE = `Usage: bun run build [target] [--only default|fallback]
Targets: ${TARGETS.join(", ")} (default: this machine)
The default build needs a machine of the target's own platform.`;

function fail(message: string): never {
  console.error(`error: ${message}\n${USAGE}`);
  process.exit(2);
}

function parse() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { only: { type: "string" } },
    });
  } catch (error) {
    return fail((error as Error).message);
  }
}

function compile(target: string, flags: string[], outfile: string): void {
  const { exitCode } = Bun.spawnSync(
    [
      process.execPath,
      "build",
      "--compile",
      ...ISOLATION,
      ...flags,
      `--target=bun-${target}`,
      `--outfile=${outfile}`,
      "src/cli.ts",
    ],
    { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] },
  );
  if (exitCode !== 0) process.exit(1);
}

/** Lists every binary of this version in the folder, in the format of `sha256sum`. */
async function writeChecksums(folder: string): Promise<void> {
  const binaries = readdirSync(folder)
    .filter((name) => name.startsWith(`mergeship-${version}-`))
    .sort();
  const lines = await Promise.all(
    binaries.map(async (name) => {
      const content = await Bun.file(join(folder, name)).arrayBuffer();
      return `${new Bun.CryptoHasher("sha256").update(content).digest("hex")}  ${name}\n`;
    }),
  );
  await Bun.write(join(folder, "checksums.txt"), lines.join(""));
}

const { values, positionals } = parse();
const [target = HOST, extra] = positionals;
if (extra !== undefined) fail(`Unexpected argument: ${extra}`);
if (!TARGETS.includes(target)) fail(`Unknown target: ${target}`);
if (values.only !== undefined && !Object.hasOwn(BUILDS, values.only))
  fail(`Unknown build: ${values.only}`);
if (values.only !== "fallback" && target !== HOST)
  fail(
    `The default build for ${target} cannot be made on ${HOST}. Use --only fallback.`,
  );

for (const [build, flags] of Object.entries(BUILDS)) {
  if (values.only !== undefined && values.only !== build) continue;
  const folder = join(ROOT, "dist", build);
  mkdirSync(folder, { recursive: true });
  const extension = target.startsWith("windows") ? ".exe" : "";
  const name = `mergeship-${version}-${target}${extension}`;
  compile(target, flags, join(folder, name));
  await writeChecksums(folder);
}
