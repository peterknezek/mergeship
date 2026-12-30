import { afterAll, expect, test } from "bun:test";
import { type Job, startRunner } from "../action/running.ts";
import { type Repository, startServer } from "../server/server.ts";
import {
  cannotRun,
  mergeshipItself,
  page,
  putBinaries,
  REPOSITORY,
  readWorkflow,
  runJob,
  wants,
} from "./releasing.ts";

// What single jobs do after a failure, and what they refuse.

const server = startServer();
afterAll(server.stop);
const { jobs, permissions } = readWorkflow("release");
const { move } = readWorkflow("major-tag").jobs as { move: Job };
const job = (name: string) => jobs[name] as Job;
const home = () => server.state.github?.[REPOSITORY];
const [A, B, C] = ["a", "b", "c"].map((digit) => digit.repeat(40)) as [
  string,
  string,
  string,
];
const DONE = { "checksums.txt": "sums" };

function reset(repository: Partial<Repository> = {}): void {
  server.reset({
    github: { [REPOSITORY]: { default_branch: "main", ...repository } },
  });
}

const testJob = test.skipIf(cannotRun);

testJob("nothing is released while the package is private", async () => {
  const { path, sha } = mergeshipItself({ isPrivate: true });
  reset({ commits: [{ sha }] });
  const plan = await runJob(server, startRunner(server), job("plan"), {
    workspace: path,
    sha,
  });
  expect(plan.exitCode).not.toBe(0);
  expect(plan.log).toContain("private: true");
  expect(server.writes).toEqual([]);
});

testJob("a changed or a missing binary is not attested", async () => {
  const runner = startRunner(server);
  const attest = () => runJob(server, runner, job("attest"));
  putBinaries(runner, "1.0.0");
  runner.artifacts
    .get("binary-linux-x64")
    ?.set("mergeship-1.0.0-linux-x64", "evil\n");
  expect((await attest()).exitCode).not.toBe(0);
  putBinaries(runner, "1.0.0");
  runner.artifacts.delete("binary-linux-x64");
  expect((await attest()).exitCode).not.toBe(0);
  expect(runner.artifacts.has("release-assets")).toBe(false);
});

/** Uploads new files to a release that has these already. */
async function upload(assets: Record<string, string>, broken: string[] = []) {
  reset({ releases: [{ ...page("v1.0.0", assets), broken }] });
  const runner = startRunner(server);
  const files = { "mergeship-1.0.0-a": "new a", "checksums.txt": "new sums" };
  runner.artifacts.set("release-assets", new Map(Object.entries(files)));
  const needs = { plan: { outputs: { tag: "v1.0.0" } } };
  const { exitCode } = await runJob(server, runner, job("assets"), { needs });
  expect(exitCode).toBe(0);
  return { files, assets: home()?.releases?.[0]?.assets };
}

testJob("an upload that broke off is done again", async () => {
  const { files, assets } = await upload(
    { "mergeship-1.0.0-a": "half", "checksums.txt": "ha" },
    ["checksums.txt"],
  );
  expect(assets).toEqual(files);
  // The installer needs this file, so it must not be there before the others.
  expect(Object.keys(assets ?? {}).at(-1)).toBe("checksums.txt");
});

testJob("the files of a complete release are never replaced", async () => {
  const before = { "mergeship-1.0.0-a": "old a", ...DONE };
  expect((await upload(before)).assets).toEqual(before);
  expect(server.writes).toEqual([]);
});

testJob("a healed release without binaries fails visibly", async () => {
  const runner = startRunner(server);
  const heal = [
    { tag: "v1.0.1", sha: A },
    { tag: "v1.0.2", sha: B },
  ];
  runner.artifacts.set(
    "mergeship-plan",
    new Map([["plan.json", JSON.stringify({ heal })]]),
  );
  const check = () => runJob(server, runner, job("healed"));
  reset({ releases: [page("v1.0.1", DONE), page("v1.0.2", {}, 2)] });
  const refused = await check();
  expect(refused.exitCode).toBe(1);
  expect(refused.log).toContain("::error::v1.0.2 was healed");
  expect(refused.log).toContain(B);
  expect(refused.log).not.toContain("v1.0.1");
  reset({ releases: [page("v1.0.1", DONE), page("v1.0.2", DONE, 2)] });
  expect((await check()).exitCode).toBe(0);
});

testJob("the major tag goes to the highest release with binaries", async () => {
  const run = () => runJob(server, startRunner(server), move);
  const tags = { v1: A, "v1.9.0": A, "v1.10.0": B, "v1.11.0": C };
  const releases = [
    page("v1.11.0", {}),
    page("v1.9.0", DONE, 2),
    page("v1.10.0", DONE, 3),
    { ...page("v3.0.0", DONE, 4), draft: true },
    page("nightly", DONE, 5),
  ];
  reset({ tags, releases });
  expect((await run()).exitCode).toBe(0);
  expect(home()?.tags).toEqual({ ...tags, v1: B });
  const { length } = server.writes;
  expect((await run()).log).toContain("already on v1.10.0");
  expect(server.writes).toHaveLength(length);

  // The next major version gets its own tag, and the old one stays.
  reset({
    tags: { v1: B, "v1.10.0": B, "v2.0.0": C },
    releases: [page("v2.0.0", DONE), page("v1.10.0", DONE, 2)],
  });
  expect((await run()).exitCode).toBe(0);
  expect(home()?.tags).toMatchObject({ v1: B, v2: C });

  reset({ releases: [page("v1.0.0", {})] });
  expect((await run()).log).toContain("no release with binaries");
  expect(server.writes).toEqual([]);
});

test("jobs that can write to the repository run no build and no dependencies", () => {
  expect(permissions).toEqual({});
  const allowed = (name: string) => job(name).permissions;
  const writers = Object.keys(jobs).filter(
    (name) => allowed(name)?.contents === "write",
  );
  expect(writers).toEqual(["finalize", "assets", "major-tag"]);
  for (const name of ["assets", "healed", "attest"])
    expect(JSON.stringify(job(name).steps)).not.toMatch(/checkout@|\bbun\b/);
  expect(JSON.stringify(move.steps)).not.toMatch(/checkout@|\bbun\b/);
  expect(JSON.stringify(job("finalize").steps)).not.toMatch(
    /(?<!--no-)install|bun run/,
  );
  for (const name of ["plan", "build", "package"])
    expect(Object.values(allowed(name) ?? {})).not.toContain("write");
});

test("only main can start a release, and healing alone runs finalize", () => {
  const at = (ref: string) => wants(job("plan"), { github: { ref } });
  expect(at("refs/heads/main")).toBe(true);
  expect(at("refs/heads/other")).toBe(false);
  const needs = {
    plan: { result: "success", outputs: { released: "false", heal: "true" } },
    publish: { result: "skipped" },
    finalize: { result: "success" },
  };
  const wanted = Object.keys(jobs).filter(
    (name) => name !== "plan" && job(name).if && wants(job(name), { needs }),
  );
  expect(wanted).toEqual(["finalize", "healed"]);
  const failed = { ...needs, publish: { result: "failure" } };
  expect(wants(job("finalize"), { needs: failed })).toBe(false);
});
