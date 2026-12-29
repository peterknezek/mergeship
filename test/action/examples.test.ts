import { afterAll, beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../cli/helpers.ts";
import { pullRequest } from "../cli/previewing.ts";
import { isMissing, NAME, project, trustedJob } from "../cli/publishing.ts";
import { type State, startServer } from "../server/server.ts";
import { readExample, released, runExample, startRunner } from "./running.ts";

// The example workflows, from the first job to the last, with the real npm.

const REPOSITORY = "octo/cat";
const server = startServer();
afterAll(server.stop);
beforeEach(() => reset());

/** The project, and mergeship itself. */
function reset(repository = {}, npm: State["npm"] = {}): void {
  server.reset({
    npm,
    trusted: { packages: [NAME] },
    github: {
      ...released().github,
      [REPOSITORY]: { default_branch: "main", ...repository },
    },
  });
}

/** A job of this project, with an ID token only if its permissions allow one. */
function jobEnv(sha: string) {
  const file = join(tempFolder(), "event.json");
  const repository = { full_name: REPOSITORY, default_branch: "main" };
  writeFileSync(file, JSON.stringify({ repository }));
  return (permissions: Record<string, string>) => ({
    ...(permissions["id-token"] === "write" && trustedJob(server)),
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_REF: "refs/heads/main",
    GITHUB_SHA: sha,
    GITHUB_EVENT_PATH: file,
  });
}

/** Merges a commit into a project that has released 1.0.0, and runs the release workflow. */
function startProject(message: string) {
  const made = project();
  const first = made.head();
  made.tag("v1.0.0");
  const sha = made.commit(message).head();
  const page = { tag_name: "v1.0.0", name: "", body: "a", draft: false };
  reset(
    {
      commits: [{ sha: first }, { sha }],
      tags: { "v1.0.0": first },
      releases: [{ ...page, id: 1, html_url: "" }],
    },
    { [NAME]: { "1.0.0": { gitHead: first } } },
  );
  const runner = startRunner(server);
  const release = () =>
    runExample(runner, "release", { project: made.path, env: jobEnv(sha) });
  return { ...made, sha, release };
}

const home = () => server.state.github?.[REPOSITORY];
const results = (jobs: Awaited<ReturnType<typeof runExample>>) =>
  Object.values(jobs).map(({ result }) => result);

const testNpm = test.skipIf(isMissing("npm", "11.5.1"));

testNpm("a releasable merge is published, tagged and presented", async () => {
  const { sha, release } = startProject("feat: b");
  const jobs = await release();
  expect(jobs.publish?.log).toContain(`${NAME}@1.1.0`);
  expect(results(jobs)).toEqual(["success", "success", "success"]);
  expect(jobs.plan?.outputs).toEqual({
    released: "true",
    version: "1.1.0",
    sha,
    heal: "false",
  });
  expect(server.state.npm?.[NAME]?.["1.1.0"]?.gitHead).toBe(sha);
  expect(home()?.tags?.["v1.1.0"]).toBe(sha);
  expect(home()?.releases?.at(-1)).toMatchObject({ tag_name: "v1.1.0" });
  expect(home()?.releases?.at(-1)?.body).toContain("## Features");
});

test("a merge without a releasable commit runs only plan, and succeeds", async () => {
  const jobs = await startProject("docs: b").release();
  expect(results(jobs)).toEqual(["success", "skipped", "skipped"]);
  expect(server.writes).toEqual([]);
});

testNpm(
  "a failed publish leaves the repository alone, and the next run heals",
  async () => {
    const { sha, release } = startProject("fix: b");
    server.fail(`PUT /${NAME}`, 500, { times: 1 });
    expect(results(await release())).toEqual(["success", "failure", "skipped"]);
    expect(home()?.tags).not.toHaveProperty("v1.0.1");

    // The version is on the registry now, but finalize never ran.
    server.reset({
      ...server.state,
      npm: {
        [NAME]: { ...server.state.npm?.[NAME], "1.0.1": { gitHead: sha } },
      },
    });
    const jobs = await release();
    expect(jobs.plan?.outputs).toMatchObject({
      released: "false",
      heal: "true",
    });
    expect(results(jobs)).toEqual(["success", "skipped", "success"]);
    expect(home()?.tags?.["v1.0.1"]).toBe(sha);
  },
);

test("only the finalize job may write to the repository, and it checks nothing out", () => {
  const { jobs, permissions } = readExample("release");
  expect(permissions).toEqual({});
  const writers = Object.entries(jobs).filter(
    ([, job]) => job.permissions?.contents !== "read",
  );
  expect(writers.map(([id]) => id)).toEqual(["finalize"]);
  const [, finalize] = writers[0] ?? [];
  expect(finalize?.permissions).toEqual({ contents: "write" });
  expect(finalize?.steps).toHaveLength(1);
});

test("a pull request gets one comment with its preview", async () => {
  const made = pullRequest({ own: ["x"] });
  const runner = startRunner(server);
  const title = "--feat(x): `$(touch hacked)` \"'";
  const run = (title: string) =>
    runExample(runner, "preview", {
      project: made.path,
      event: { pull_request: { title } },
      env: () => ({
        ...jobEnv(made.mergeSha)({}),
        GITHUB_REF: "refs/pull/7/merge",
        GITHUB_BASE_REF: "main",
      }),
    });
  const { preview } = await run(title);
  expect(preview?.log).not.toContain("error:");
  expect(preview?.result).toBe("success");
  expect(readdirSync(made.path)).not.toContain("hacked");
  const comments = () => home()?.comments?.[7] ?? [];
  expect(comments()).toHaveLength(1);
  expect(comments()[0]?.body).toContain("will not create a release");
  await run("feat: b");
  expect(comments()).toHaveLength(1);
  expect(comments()[0]?.body).toContain("**1.3.0**");
  expect(runner.artifacts.size).toBe(0);
});

test("the guide and the README show the examples as they are", () => {
  const read = (path: string) =>
    readFileSync(join(import.meta.dir, "../..", path), "utf8").replaceAll(
      "\r\n",
      "\n",
    );
  const guide = read("doc/mergeship implementation guide.md");
  const shown = (name: string) =>
    `\`\`\`yaml\n${read(`examples/${name}.yml`)}\`\`\``;
  for (const name of ["release", "preview"])
    expect(guide.includes(shown(name))).toBe(true);
  expect(read("README.md").includes(shown("release"))).toBe(true);
});
