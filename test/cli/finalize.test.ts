import { afterAll, beforeEach, expect, test } from "bun:test";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answer, startServer } from "../server/server.ts";
import {
  API,
  CREATE_RELEASE,
  CREATE_TAG,
  finalizeAt,
  NAME,
  NOTES,
  OTHER,
  planned,
  published,
  REPOSITORY,
  release,
  SHA,
} from "./finalizing.ts";
import { mergeshipAt, PACKAGE, repo, tempFolder } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset(published()));

const finalize = (
  folder: string,
  flags?: string[],
  env?: Record<string, string | undefined>,
) => finalizeAt(server, folder, flags, env);

const TAGGED = { tags: { "v1.3.0": SHA } };

// The idempotency table in section 10 of the guide.

test("creates the tag and then the GitHub release", async () => {
  const folder = planned();
  const { exitCode, stdout } = await finalize(folder);
  expect(exitCode).toBe(0);
  expect(stdout).toBe(`${server.url}/${REPOSITORY}/releases/tag/v1.3.0\n`);
  expect(server.writes).toEqual([CREATE_TAG, CREATE_RELEASE]);

  // Again, with the state that the first run left.
  const again = await finalize(folder);
  expect(again.exitCode).toBe(0);
  expect(again.stdout).toBe(stdout);
  expect(server.writes).toHaveLength(2);
});

test("creates only the GitHub release if the tag is there", async () => {
  server.reset(published(TAGGED));
  expect((await finalize(planned())).exitCode).toBe(0);
  expect(server.writes).toEqual([CREATE_RELEASE]);
});

test("changes nothing if the tag and the GitHub release are there", async () => {
  const releases = [release("v1.3.0", "Edited by hand")];
  server.reset(published({ ...TAGGED, releases }));
  const { exitCode, stdout } = await finalize(planned());
  expect(exitCode).toBe(0);
  expect(stdout).toBe(`${releases[0]?.html_url}\n`);
  expect(server.writes).toEqual([]);
});

test("adds notes to a GitHub release that has none", async () => {
  server.reset(published({ ...TAGGED, releases: [release("v1.3.0", "")] }));
  expect((await finalize(planned())).exitCode).toBe(0);
  expect(server.writes).toEqual([
    {
      ...CREATE_RELEASE,
      method: "PATCH",
      path: `${API}/releases/7`,
      body: { body: NOTES, make_latest: "true" },
    },
  ]);
});

test("refuses a tag on another commit", async () => {
  server.reset(published({ tags: { "v1.3.0": OTHER } }));
  const { exitCode, stdout, stderr } = await finalize(planned());
  expect(exitCode).toBe(5);
  expect(stdout).toBe("");
  expect(stderr).toContain("v1.3.0");
  expect(stderr).toContain(OTHER);
  expect(stderr).toContain("Nothing was changed.");
  expect(server.writes).toEqual([]);
});

test("refuses a version that was published from another commit", async () => {
  server.reset({
    ...published(),
    npm: { [NAME]: { "1.3.0": { gitHead: OTHER } } },
  });
  const { exitCode, stderr } = await finalize(planned());
  expect(exitCode).toBe(5);
  expect(stderr).toContain(`${NAME}@1.3.0`);
  expect(stderr).toContain(OTHER);
  expect(stderr).toContain("Nothing was changed.");
  expect(server.writes).toEqual([]);
});

const BRANCH = `GET ${API}/compare/${SHA}...main`;
for (const [name, answer] of [
  ["diverged", { status: 200, body: { status: "diverged" } }],
  ["behind", { status: 200, body: { status: "behind" } }],
  ["without a common commit", 404],
] as [string, Answer][]) {
  test(`refuses a planned SHA when the branch is ${name}`, async () => {
    server.fail(BRANCH, answer);
    const { exitCode, stderr } = await finalize(planned());
    expect(exitCode).toBe(5);
    expect(stderr).toContain(SHA);
    expect(stderr).toContain("main");
    expect(stderr).toContain("Nothing was changed.");
    expect(server.writes).toEqual([]);
  });
}

test("nothing to release is a success, and asks nobody", async () => {
  const reason = "No release: there are no commits.";
  const folder = planned({
    released: false,
    reason,
    bump: "none",
    version: undefined,
    tag: undefined,
  });
  const { exitCode, stdout, stderr } = await finalize(folder, ["--json"], {
    GITHUB_TOKEN: undefined,
  });
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toEqual({ released: false, reason });
  expect(stderr).toContain(reason);
  expect(server.requests).toEqual([]);
});

// Other states.

test("accepts a branch that has moved on, whatever its name", async () => {
  const commits = [{ sha: SHA }, { sha: OTHER }];
  const branches = { "release/a#1": OTHER };
  server.reset(published({ commits, branches }));
  const { exitCode } = await finalize(planned({ branch: "release/a#1" }));
  expect(exitCode).toBe(0);
  expect(server.writes[0]).toEqual(CREATE_TAG);
});

test("accepts an annotated tag on the planned SHA", async () => {
  const object = "c".repeat(40);
  const tags = { "v1.3.0": object };
  server.reset(published({ tags, annotated: { [object]: SHA } }));
  expect((await finalize(planned())).exitCode).toBe(0);
  expect(server.writes).toEqual([CREATE_RELEASE]);
});

test("without a registry, only the tag and the branch are checked", async () => {
  server.reset({ ...published(), npm: {} });
  expect((await finalize(planned({ package: null }))).exitCode).toBe(0);
  expect(server.requests.every(({ path }) => path.startsWith(API))).toBe(true);
  expect(server.writes).toHaveLength(2);
});

test("--no-verify-publish asks no registry, and says so", async () => {
  server.reset({ ...published(), npm: {} });
  const result = await finalize(planned(), ["--no-verify-publish"]);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toContain("warning:");
  expect(server.requests.every(({ path }) => path.startsWith(API))).toBe(true);
});

test("a version without gitHead is confirmed by its attestation", async () => {
  const integrity = `sha512-${Buffer.alloc(64, 1).toString("base64")}`;
  const predicateType = "https://slsa.dev/provenance/v1";
  const statement = {
    subject: [{ digest: { sha512: Buffer.alloc(64, 1).toString("hex") } }],
    predicate: {
      buildDefinition: {
        resolvedDependencies: [
          {
            uri: `git+https://github.com/${REPOSITORY}@refs/heads/main`,
            digest: { gitCommit: SHA },
          },
        ],
      },
    },
  };
  const payload = Buffer.from(JSON.stringify(statement)).toString("base64");
  const dist = { integrity, attestations: { provenance: { predicateType } } };
  server.reset({
    ...published(),
    npm: { [NAME]: { "1.3.0": { dist } } },
    attestations: {
      [`${NAME}@1.3.0`]: {
        attestations: [
          { predicateType, bundle: { dsseEnvelope: { payload } } },
        ],
      },
    },
  });
  expect((await finalize(planned())).exitCode).toBe(0);
  expect(server.writes).toHaveLength(2);
});

for (const [latest, flags, expected] of [
  ["v1.2.4", [], "true"],
  ["v2.0.0", [], "false"],
  ["nightly", [], "legacy"],
  ["v2.0.0", ["--make-latest", "true"], "true"],
  ["v1.2.4", ["--make-latest=false"], "false"],
] as [string, string[], string][]) {
  test(`after ${latest}, ${flags.join(" ") || "no flag"} sends ${expected}`, async () => {
    server.reset(published({ releases: [release(latest, "Notes")] }));
    expect((await finalize(planned(), flags)).exitCode).toBe(0);
    expect(server.writes[1]?.body).toMatchObject({ make_latest: expected });
  });
}

test("sets the outputs and the job summary", async () => {
  const folder = tempFolder();
  const output = join(folder, "output");
  const summary = join(folder, "summary");
  const { exitCode, stdout } = await finalize(planned(), ["--json"], {
    GITHUB_REPOSITORY: "Octo/Cat",
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  });
  expect(exitCode).toBe(0);
  const url = `${server.url}/${REPOSITORY}/releases/tag/v1.3.0`;
  expect(JSON.parse(stdout)).toEqual({
    released: true,
    version: "1.3.0",
    tag: "v1.3.0",
    sha: SHA,
    release_url: url,
  });
  expect(readFileSync(output, "utf8")).toMatch(
    /^tag<<(.+)\nv1\.3\.0\n\1\nrelease-url<<(.+)\nhttp.+\/v1\.3\.0\n\2\n$/,
  );
  expect(readFileSync(summary, "utf8")).toContain(url);
});

test("finishes what plan started", async () => {
  const made = repo().commit("feat: a").tag("v1.0.0").commit("feat: b");
  const sha = made.head();
  server.reset({ ...published({ commits: [{ sha }] }), npm: {} });
  const env = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_REF: "refs/heads/main" };
  const plan = await mergeshipAt(server, made.path, ["plan"], env);
  expect(plan.stdout).toBe("1.1.0\n");
  const npm = { [PACKAGE]: { "1.1.0": { gitHead: sha } } };
  server.reset({ ...published({ commits: [{ sha }] }), npm });
  const result = await mergeshipAt(server, made.path, ["finalize"], {
    ...env,
    GITHUB_TOKEN: "github-token-of-a-test",
  });
  expect(result.exitCode).toBe(0);
  expect(server.writes[0]?.body).toEqual({ ref: "refs/tags/v1.1.0", sha });
  expect(server.writes[1]?.body).toMatchObject({
    body: readFileSync(join(made.path, ".mergeship/notes.md"), "utf8"),
  });
});

// Refusals before anything is asked.

for (const [name, folder, flags, env, message] of [
  ["no plan", () => tempFolder(), [], {}, "There is no plan"],
  [
    "a plan of a later version",
    () => planned({ schema_version: 2 }),
    [],
    {},
    "`schema_version` 2",
  ],
  [
    "a plan that is not JSON",
    () => {
      const folder = planned();
      writeFileSync(join(folder, "plan.json"), "{");
      return folder;
    },
    [],
    {},
    "not valid JSON",
  ],
  [
    "no notes",
    () => {
      const folder = planned();
      rmSync(join(folder, "notes.md"));
      return folder;
    },
    [],
    {},
    "notes",
  ],
  ["no token", planned, [], { GITHUB_TOKEN: undefined }, "GITHUB_TOKEN"],
  [
    "a plan of another repository",
    planned,
    [],
    { GITHUB_REPOSITORY: "octo/dog" },
    "octo/dog",
  ],
  ["a wrong flag", planned, ["--make-latest", "yes"], {}, "--make-latest"],
] as [
  string,
  () => string,
  string[],
  Record<string, string | undefined>,
  string,
][]) {
  test(`refuses ${name} with exit code 2`, async () => {
    const { exitCode, stderr } = await finalize(folder(), flags, env);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(message);
    expect(stderr).toContain("Nothing was changed.");
    expect(server.requests).toEqual([]);
  });
}

// GitHub says no.

const RULES =
  "Repository rule violations found\n\nCannot create ref due to creations being restricted.\n\n";
for (const [name, answer, message, next] of [
  [
    "a protected tag",
    { status: 422, body: { message: RULES } },
    "creations being restricted",
    "bypass list",
  ],
  [
    "a token that may only read",
    {
      status: 403,
      body: { message: "Resource not accessible by integration" },
    },
    "Resource not accessible by integration",
    "contents: write",
  ],
] as [string, Answer, string, string][]) {
  test(`explains ${name}`, async () => {
    server.fail(`POST ${API}/git/refs`, answer);
    const { exitCode, stderr } = await finalize(planned());
    expect(exitCode).toBe(4);
    expect(stderr).toContain("the tag v1.3.0");
    expect(stderr).toContain(message);
    expect(stderr).toContain("Nothing was changed.");
    expect(stderr).toContain(next);
    // An answer is final. Only a missing one is worth another try.
    expect(server.writes).toEqual([CREATE_TAG]);
  });
}

test("a rejected token is found before anything is written", async () => {
  server.fail(BRANCH, 401);
  const { exitCode, stderr } = await finalize(planned());
  expect(exitCode).toBe(4);
  expect(stderr).toContain("401");
  expect(stderr).toContain("Nothing was changed.");
  expect(stderr).toContain("GITHUB_TOKEN");
  expect(server.writes).toEqual([]);
});

test("a refused GitHub release says that the tag was created", async () => {
  server.fail(`POST ${API}/releases`, 422);
  const folder = planned();
  const { exitCode, stderr } = await finalize(folder);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("The tag v1.3.0 was created");
  expect(stderr).not.toContain("Nothing was changed.");

  // On the next run the tag is not new.
  const again = await finalize(folder);
  expect(again.stderr).toContain("Nothing was changed.");
});

test("outputs that cannot be written do not hide what was done", async () => {
  const env = { GITHUB_OUTPUT: tempFolder() };
  const { exitCode, stderr } = await finalize(planned(), [], env);
  expect(exitCode).toBe(2);
  expect(stderr).toContain("The tag v1.3.0 and its GitHub release exist.");
});
