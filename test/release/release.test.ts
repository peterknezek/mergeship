import { afterAll, expect, test } from "bun:test";
import { ATTESTATION, sha256, startRunner } from "../action/running.ts";
import { packed, uploads } from "../cli/publishing.ts";
import { startServer } from "../server/server.ts";
import {
  cannotRun,
  mergeshipItself,
  putBinaries,
  REPOSITORY,
  readWorkflow,
  runJob,
  TARGETS,
} from "./releasing.ts";

const server = startServer();
afterAll(server.stop);
const { jobs } = readWorkflow("release");
const { move } = readWorkflow("major-tag").jobs;
const home = () => server.state.github?.[REPOSITORY];

const FILES = [
  "checksums.txt",
  ...TARGETS.map(
    (target) =>
      `mergeship-1.0.0-${target}${target.startsWith("windows") ? ".exe" : ""}`,
  ),
];

/** One release from the first job to the last. A job can be run again. */
function start() {
  const { path, sha } = mergeshipItself();
  server.reset({
    trusted: { packages: ["mergeship"] },
    github: { [REPOSITORY]: { default_branch: "main", commits: [{ sha }] } },
  });
  const runner = startRunner(server);
  const needs: Record<string, object> = {};
  const run = async (name: string, checkout = false) => {
    const job = name === "major-tag" ? move : jobs[name];
    if (!job) throw new Error(name);
    const ran = await runJob(server, runner, job, {
      needs,
      sha,
      ...(checkout && { workspace: path }),
    });
    needs[name] = { outputs: ran.outputs };
    return ran;
  };
  return { runner, run, sha };
}

test.skipIf(cannotRun)(
  "a release is published, tagged, and gets binaries that the installer accepts",
  async () => {
    const { runner, run, sha } = start();
    const plan = await run("plan", true);
    expect(plan.log).not.toContain("error:");
    expect(plan.outputs).toEqual({
      released: "true",
      version: "1.0.0",
      tag: "v1.0.0",
      sha,
      heal: "false",
    });

    putBinaries(runner, "1.0.0");
    expect((await run("attest")).exitCode).toBe(0);
    expect(server.writes).toEqual([]);

    const publish = await run("publish", true);
    expect(publish.log).not.toContain("error:");
    expect(server.state.npm?.mergeship?.["1.0.0"]?.gitHead).toBe(sha);
    const upload = await packed(uploads(server)[0]);
    expect(upload.names).toEqual([
      "package/LICENSE",
      "package/README.md",
      "package/dist/mergeship.js",
      "package/package.json",
    ]);
    expect(home()?.tags).toEqual({});

    expect((await run("finalize", true)).exitCode).toBe(0);
    expect(home()?.tags).toEqual({ "v1.0.0": sha });

    // It breaks off in the middle, and the job is run again.
    server.fail("POST /repos/peterknezek/mergeship/releases/1/assets", 502, {
      times: 1,
    });
    expect((await run("assets")).exitCode).not.toBe(0);
    expect((await run("assets")).exitCode).toBe(0);
    const assets = home()?.releases?.[0]?.assets ?? {};
    expect(Object.keys(assets).sort()).toEqual(FILES);

    expect((await run("major-tag")).log).toContain("v1 created on v1.0.0");
    expect(home()?.tags).toEqual({ "v1.0.0": sha, v1: sha });

    runner.attest(
      ...Object.values(assets).map((content) => ({
        ...ATTESTATION,
        digest: sha256(content),
        repo: REPOSITORY,
        identity: ATTESTATION.identity.replace(
          "peterknezek/mergeship",
          REPOSITORY,
        ),
        commit: sha,
      })),
    );
    const { log } = await runner.startJob().use("publish", {
      inputs: { version: "1.0.0", registry: "none" },
      github: { action_repository: REPOSITORY },
    });
    expect(log).toContain("checksum and attestation verified");
  },
  30_000,
);
