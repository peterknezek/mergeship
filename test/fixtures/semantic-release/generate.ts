/** Records what semantic-release does with every range in ranges.ts. See README.md. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Range, ranges } from "./ranges.ts";

/** The packages that decide a version. The generator refuses to run with any other version. */
const VERSIONS = {
  "semantic-release": "26.0.3",
  "@semantic-release/core": "1.0.0",
  "@semantic-release/commit-analyzer": "14.0.0",
  "conventional-changelog-angular": "9.4.3",
  "conventional-commits-filter": "6.0.1",
  "conventional-commits-parser": "7.1.6",
};

const OUTPUT = join(import.meta.dir, "compatibility.json");
const FIRST_COMMIT_TIME = 1_700_000_000;

interface Commit {
  sha: string;
  message: string;
}

const installed = process.argv[2];
if (!installed)
  throw new Error("usage: generate.ts <folder with semantic-release>");
const modules = resolve(installed, "node_modules");
for (const [name, version] of Object.entries(VERSIONS)) {
  const found = JSON.parse(
    readFileSync(join(modules, name, "package.json"), "utf8"),
  ).version;
  if (found !== version)
    throw new Error(`${name} is ${found}, expected ${version}`);
}

const names = new Set(ranges.map(({ name }) => name));
if (names.size !== ranges.length) throw new Error("two ranges share a name");

const root = mkdtempSync(join(tmpdir(), "mergeship-semantic-release-"));

/** Built from nothing, so that no token, login or git setting of the developer is used. */
const env = {
  PATH: process.env.PATH ?? "",
  HOME: root,
  GIT_CONFIG_GLOBAL: join(root, "no-such-config"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  GIT_AUTHOR_NAME: "Octo Cat",
  GIT_AUTHOR_EMAIL: "octocat@example.com",
  GIT_COMMITTER_NAME: "Octo Cat",
  GIT_COMMITTER_EMAIL: "octocat@example.com",
};

async function run(
  cwd: string,
  command: string[],
  { stdin = "", extra = {} } = {},
): Promise<string> {
  const child = Bun.spawn(command, {
    cwd,
    env: { ...env, ...extra },
    stdin: Buffer.from(stdin),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0)
    throw new Error(`${command.join(" ")} failed:\n${stdout}${stderr}`);
  return stdout;
}

/** Builds the repository and its local bare remote. Fixed times keep the SHAs the same in every run. */
async function build(folder: string, range: Range): Promise<Commit[]> {
  const repo = join(folder, "repo");
  let time = FIRST_COMMIT_TIME;
  const commit = async (message: string) => {
    const date = `${time++} +0000`;
    await run(
      repo,
      ["git", "commit", "--allow-empty", "--cleanup=verbatim", "--file=-"],
      {
        stdin: message,
        extra: { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
      },
    );
    return (await run(repo, ["git", "rev-parse", "HEAD"])).trim();
  };

  await run(root, ["git", "init", "--bare", "-b", "main", `${folder}/remote`]);
  await run(root, ["git", "init", "-b", "main", repo]);
  let released: string | undefined;
  if (range.last !== null) {
    released = await commit("feat: released");
    await run(repo, ["git", "tag", `v${range.last}`]);
  }

  const commits: Commit[] = [];
  const shas = {
    inRange(index: number): string {
      const found = commits[index];
      if (!found) throw new Error(`${range.name}: no commit ${index} yet`);
      return found.sha;
    },
    get released(): string {
      if (!released) throw new Error(`${range.name}: no released commit`);
      return released;
    },
  };
  for (const template of range.messages) {
    const message = typeof template === "string" ? template : template(shas);
    commits.push({ sha: await commit(message), message });
  }
  await run(repo, ["git", "remote", "add", "origin", `${folder}/remote`]);
  await run(repo, ["git", "push", "--tags", "origin", "main"]);
  return commits;
}

/** Runs the real command and reads the version from its log. */
async function nextVersion(folder: string): Promise<string | null> {
  const log = await run(join(folder, "repo"), [
    "node",
    join(modules, "semantic-release/bin/semantic-release.js"),
    "--dry-run",
    "--branches=main",
    `--repository-url=file://${folder}/remote`,
    "--plugins=@semantic-release/commit-analyzer",
  ]);
  const version = /next release version is (\d+\.\d+\.\d+)$/m.exec(log)?.[1];
  const none = log.includes("no relevant changes, so no new version");
  if ((version === undefined) !== none)
    throw new Error(`cannot read the result from:\n${log}`);
  return version ?? null;
}

async function record(range: Range, index: number) {
  const folder = join(root, String(index));
  const commits = await build(folder, range);
  const actual = await nextVersion(folder);
  const { name, last, mergeship } = range;
  if (mergeship?.expected === actual)
    throw new Error(`${name}: listed as a difference, but both give ${actual}`);
  return { name, last, commits, actual, mergeship };
}

try {
  const results: Awaited<ReturnType<typeof record>>[] = [];
  const queue = ranges.entries();
  await Promise.all(
    Array.from({ length: availableParallelism() }, async () => {
      for (const [index, range] of queue)
        results[index] = await record(range, index);
    }),
  );
  const data = {
    generatedWith: VERSIONS,
    same: results
      .filter(({ mergeship }) => !mergeship)
      .map(({ name, last, commits, actual }) => ({
        name,
        last,
        commits,
        expected: actual,
      })),
    different: results.flatMap(({ name, last, commits, actual, mergeship }) =>
      mergeship
        ? {
            name,
            why: mergeship.why,
            last,
            commits,
            semanticRelease: actual,
            mergeship: mergeship.expected,
          }
        : [],
    ),
  };
  writeFileSync(OUTPUT, `${JSON.stringify(data, null, 2)}\n`);
  console.log(
    `${data.same.length} the same, ${data.different.length} different`,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
