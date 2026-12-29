import { afterAll, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { HealEntry } from "../../src/core/schema.ts";
import { type State, startServer } from "../server/server.ts";
import {
  API,
  CREATE_RELEASE,
  CREATE_TAG,
  finalizeAt,
  NAME,
  OTHER,
  planned,
  REPOSITORY,
  release,
  SHA,
} from "./finalizing.ts";
import { mergeshipAt, PACKAGE, repo, tempFolder } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset(state()));

const FIRST = "1".repeat(40);
const SECOND = "2".repeat(40);
const entry = (version: string, sha: string): HealEntry => ({
  version,
  tag: `v${version}`,
  sha,
  notes: `Notes of ${version}\n`,
});
const HEAL = [entry("1.2.5", FIRST), entry("1.2.6", SECOND)];
const NOTHING_NEW = {
  released: false,
  reason: "No release: there are no commits since v1.2.6.",
  bump: "none",
  version: undefined,
  tag: undefined,
};

/** All three releases are published. The last finalized one is 1.2.4. */
function state(gitHeads: Record<string, string> = {}): State {
  const all = { "1.2.5": FIRST, "1.2.6": SECOND, "1.3.0": SHA, ...gitHeads };
  const versions = Object.entries(all).map(([version, gitHead]) => [
    version,
    { gitHead },
  ]);
  return {
    npm: { [NAME]: Object.fromEntries(versions) },
    github: {
      [REPOSITORY]: {
        default_branch: "main",
        commits: [{ sha: FIRST }, { sha: SECOND }, { sha: SHA }],
        releases: [release("v1.2.4", "Notes")],
      },
    },
  };
}

const writesFor = ({ tag, sha, notes }: HealEntry, make_latest = "true") => [
  { ...CREATE_TAG, body: { ref: `refs/tags/${tag}`, sha } },
  {
    ...CREATE_RELEASE,
    body: { tag_name: tag, name: tag, body: notes, draft: false, make_latest },
  },
];
const HEALED = HEAL.flatMap((healed) => writesFor(healed));

test("heals oldest first, and then finalizes the new release", async () => {
  const { exitCode, stdout } = await finalizeAt(
    server,
    planned({ heal: HEAL }),
  );
  expect(exitCode).toBe(0);
  expect(stdout).toBe(`${server.url}/${REPOSITORY}/releases/tag/v1.3.0\n`);
  expect(server.writes).toEqual([...HEALED, CREATE_TAG, CREATE_RELEASE]);
});

test("heals with nothing new to release, and is safe to run again", async () => {
  const folder = planned({ ...NOTHING_NEW, heal: HEAL }, "");
  const files = tempFolder();
  const summary = join(files, "summary");
  const env = { GITHUB_STEP_SUMMARY: summary };
  const { exitCode, stdout } = await finalizeAt(
    server,
    folder,
    ["--json"],
    env,
  );
  expect(exitCode).toBe(0);
  const page = (tag: string) =>
    `${server.url}/${REPOSITORY}/releases/tag/${tag}`;
  expect(JSON.parse(stdout)).toEqual({
    released: false,
    reason: NOTHING_NEW.reason,
    healed: HEAL.map(({ version, tag, sha }) => ({
      version,
      tag,
      sha,
      release_url: page(tag),
    })),
  });
  expect(server.writes).toEqual(HEALED);
  expect(readFileSync(summary, "utf8")).toBe(
    `# Healed v1.2.5\n\n[GitHub release](<${page("v1.2.5")}>)\n\n# Healed v1.2.6\n\n[GitHub release](<${page("v1.2.6")}>)\n\n`,
  );

  expect((await finalizeAt(server, folder)).exitCode).toBe(0);
  expect(server.writes).toHaveLength(HEALED.length);
});

for (const [flag, expected] of [
  ["auto", "false"],
  ["true", "false"],
  ["false", "false"],
] as const) {
  test(`--make-latest=${flag} does not make an older healed release the latest`, async () => {
    server.state.github?.[REPOSITORY]?.releases?.push(release("v2.0.0", "New"));
    const heal = HEAL.slice(0, 1);
    const folder = planned({ ...NOTHING_NEW, heal });
    await finalizeAt(server, folder, [`--make-latest=${flag}`]);
    expect(server.writes).toEqual(
      heal.flatMap((healed) => writesFor(healed, expected)),
    );
  });
}

test("--make-latest=false is also for healed releases", async () => {
  const folder = planned({ ...NOTHING_NEW, heal: HEAL });
  await finalizeAt(server, folder, ["--make-latest=false"]);
  expect(server.writes[1]?.body).toMatchObject({ make_latest: "false" });
});

test("nothing is written if one commit is not on the branch", async () => {
  const heal = [HEAL[0], entry("1.2.6", OTHER)];
  const { exitCode, stderr } = await finalizeAt(server, planned({ heal }));
  expect(exitCode).toBe(5);
  expect(stderr).toContain(OTHER);
  expect(stderr).toContain("Nothing was changed.");
  expect(server.writes).toEqual([]);
});

test("healing without a token is refused", async () => {
  const folder = planned({ ...NOTHING_NEW, heal: HEAL });
  const env = { GITHUB_TOKEN: undefined };
  const { exitCode, stderr } = await finalizeAt(server, folder, [], env);
  expect(exitCode).toBe(2);
  expect(stderr).toContain("GITHUB_TOKEN");
});

// Failures after something was healed.

const HEALED_FIRST = "Already healed: v1.2.5.";
const HEALED_BOTH = "Already healed: v1.2.5, v1.2.6.";

test("a refusal says what was healed before", async () => {
  server.reset(state({ "1.2.6": OTHER }));
  const { exitCode, stderr } = await finalizeAt(
    server,
    planned({ heal: HEAL }),
  );
  expect(exitCode).toBe(5);
  expect(stderr).toContain(`${NAME}@1.2.6 was built from commit ${OTHER}`);
  expect(stderr).toContain(`${HEALED_FIRST} Nothing else was changed.`);
  expect(stderr).not.toContain("Nothing was changed.");
  expect(server.writes).toEqual(HEALED.slice(0, 2));
});

test("a refused new release says what was healed before", async () => {
  server.reset(state({ "1.3.0": OTHER }));
  const { exitCode, stderr } = await finalizeAt(
    server,
    planned({ heal: HEAL }),
  );
  expect(exitCode).toBe(5);
  expect(stderr).toContain(`${HEALED_BOTH} Nothing else was changed.`);
  expect(server.writes).toEqual(HEALED);
});

test("a half-finished release and the healed ones are both named", async () => {
  server.fail(`GET ${API}/releases/tags/v1.2.6`, 404);
  const folder = planned({ heal: HEAL });
  const releases = server.state.github?.[REPOSITORY]?.releases;
  // GitHub refuses it, but does not show why.
  releases?.push(release("v1.2.6", "Hidden"));
  const { exitCode, stderr } = await finalizeAt(server, folder);
  expect(exitCode).toBe(4);
  expect(stderr).toContain(
    `${HEALED_FIRST} The tag v1.2.6 was created. It has no GitHub release.`,
  );
  expect(stderr).not.toContain("Nothing");
});

test("outputs that cannot be written do not hide what was healed", async () => {
  const env = { GITHUB_OUTPUT: tempFolder() };
  const folder = planned({ heal: HEAL });
  const { exitCode, stderr } = await finalizeAt(server, folder, [], env);
  expect(exitCode).toBe(2);
  expect(stderr).toContain(
    `${HEALED_BOTH} The tag v1.3.0 and its GitHub release exist.`,
  );
});

// The failure table in section 11 of the guide. The upload itself is ticket 12.

for (const [name, tags] of [
  ["row 7 and 8: published, but not tagged", {}],
  ["row 9: tagged, but without a GitHub release", { tagged: true }],
] as [string, { tagged?: boolean }][]) {
  for (const [next, message, version] of [
    ["nothing new", "docs: c", ""],
    ["a new release", "fix: c", "1.1.1"],
  ] as const) {
    test(`row 10 after ${name}, with ${next}`, async () => {
      const made = repo().commit("feat: a").tag("v1.0.0").commit("feat: b");
      const lost = made.head();
      if (tags.tagged) made.tag("v1.1.0");
      made.commit(message);
      const env = {
        GITHUB_REPOSITORY: REPOSITORY,
        GITHUB_REF: "refs/heads/main",
        GITHUB_TOKEN: "github-token-of-a-test",
      };
      const shas = made.git("rev-list", "--reverse", "HEAD").split("\n");
      server.reset({
        npm: { [PACKAGE]: { "1.1.0": { gitHead: lost } } },
        github: {
          [REPOSITORY]: {
            default_branch: "main",
            commits: shas.map((sha) => ({ sha })),
            tags: tags.tagged ? { "v1.1.0": lost } : {},
            releases: [release("v1.0.0", "Notes")],
          },
        },
      });
      const plan = await mergeshipAt(server, made.path, ["plan"], env);
      expect(plan.stdout.trim()).toBe(version);
      const npm = server.state.npm?.[PACKAGE];
      if (npm && version) npm[version] = { gitHead: made.head() };

      const result = await mergeshipAt(server, made.path, ["finalize"], env);
      expect(result.exitCode).toBe(0);
      const github = server.state.github?.[REPOSITORY];
      const all = version ? ["v1.1.0", `v${version}`] : ["v1.1.0"];
      expect(github?.tags).toEqual(
        version
          ? { "v1.1.0": lost, "v1.1.1": made.head() }
          : { "v1.1.0": lost },
      );
      expect(github?.releases?.map(({ tag_name }) => tag_name)).toEqual([
        "v1.0.0",
        ...all,
      ]);

      // The run after that has nothing left to heal.
      for (const tag of all)
        made.git("tag", "-f", tag, github?.tags?.[tag] ?? "");
      await mergeshipAt(server, made.path, ["plan"], env);
      const file = join(made.path, ".mergeship/plan.json");
      expect(JSON.parse(readFileSync(file, "utf8")).heal).toEqual([]);
    });
  }
}
