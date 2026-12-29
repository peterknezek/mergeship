import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planned, published, SHA } from "../cli/finalizing.ts";
import { repo } from "../cli/helpers.ts";
import { startServer } from "../server/server.ts";
import {
  ASSET,
  ATTESTATION,
  readAction,
  released,
  sha256,
  startRunner,
} from "./running.ts";

// What each action hands to the CLI, and what it takes back.

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset(released()));

const ACTIONS = ["plan", "publish", "finalize"];

for (const name of ACTIONS) {
  test(`${name} puts no expression into a script, and pins other actions`, () => {
    const { runs, inputs } = readAction(name);
    for (const { run, uses, env = {} } of runs.steps) {
      expect(run ?? "").not.toContain("${{");
      if (uses) expect(uses).toMatch(/^actions\/[\w-]+@[0-9a-f]{40}$/);
      // Not a name that means something to another program.
      expect(Object.keys(env)).not.toContain("PATH");
    }
    const text = JSON.stringify(runs);
    for (const input of Object.keys(inputs))
      expect(text).toContain(`inputs.${input}`);
  });
}

/** Stands in for the binary: shows how it was called. */
const SHOWS = `#!/bin/sh
for argument in "$@"; do printf '<%s>\\n' "$argument"; done
echo "npm token: $NPM_TOKEN, github token: $GITHUB_TOKEN"
`;

async function called(name: string, inputs: Record<string, string>) {
  server.reset(
    released({
      [ASSET]: SHOWS,
      "checksums.txt": `${sha256(SHOWS)}  ${ASSET}\n`,
    }),
  );
  const runner = startRunner(server);
  runner.attest({ ...ATTESTATION, digest: sha256(SHOWS) });
  runner.artifacts.set("mergeship-plan", new Map());
  const { log, exitCode } = await runner.startJob().use(name, { inputs });
  const flags = [...log.matchAll(/^<(.*)>$/gm)].map(([, flag]) => flag ?? "");
  return {
    exitCode,
    log,
    flags: flags.filter((flag) => !flag.startsWith("--plan-dir=")),
  };
}

for (const [name, inputs, flags] of [
  ["plan", {}, ["plan"]],
  [
    "plan",
    {
      branch: "a b",
      "tag-prefix": "$(x)",
      "notes-command": "a 'b' \"c\" `d`",
      "notes-timeout": "1m",
      "dry-run": "true",
      "merge-method": "merge",
      "pr-title": "--help",
    },
    [
      "plan",
      "--branch=a b",
      "--tag-prefix=$(x)",
      "--notes-command=a 'b' \"c\" `d`",
      "--notes-timeout=1m",
      "--merge-method=merge",
      "--pr-title=--help",
      "--dry-run",
    ],
  ],
  ["publish", {}, ["publish"]],
  [
    "publish",
    {
      version: "1.0.0",
      registry: "npm",
      "package-manager": "bun",
      access: "restricted",
      provenance: "false",
    },
    [
      "publish",
      "--version=1.0.0",
      "--registry=npm",
      "--package-manager=bun",
      "--access=restricted",
      "--no-provenance",
    ],
  ],
  [
    "finalize",
    {},
    ["finalize", "--config", "empty.toml", "--make-latest=auto"],
  ],
  [
    "finalize",
    { "verify-publish": "false", "make-latest": "false" },
    [
      "finalize",
      "--config",
      "empty.toml",
      "--make-latest=false",
      "--no-verify-publish",
    ],
  ],
] as [string, Record<string, string>, string[]][]) {
  test(`${name} with ${Object.keys(inputs).length || "no"} inputs`, async () => {
    expect((await called(name, inputs)).flags).toEqual(flags);
  });
}

for (const [name, input] of [
  ["plan", "dry-run"],
  ["publish", "provenance"],
  ["finalize", "verify-publish"],
] as const) {
  test(`${name} refuses a ${input} that is neither true nor false`, async () => {
    const { exitCode, log, flags } = await called(name, { [input]: "yes" });
    expect(exitCode).toBe(2);
    expect(log).toContain(`The input ${input} must be true or false.`);
    expect(log).toContain("mergeship was not run. Correct the workflow.");
    expect(flags).toEqual([]);
  });
}

test("each action passes on only the tokens it needs", async () => {
  const tokens = async (name: string, inputs: Record<string, string> = {}) =>
    /^npm token: .*$/m.exec((await called(name, inputs)).log)?.[0];
  const job = "github-token-of-a-job";
  expect(await tokens("plan")).toBe(`npm token: , github token: ${job}`);
  expect(await tokens("plan", { "registry-token": "a" })).toContain(
    "token: a,",
  );
  expect(await tokens("publish", { token: "a" })).toBe(
    "npm token: a, github token: ",
  );
  expect(await tokens("finalize", { "github-token": "b" })).toBe(
    "npm token: , github token: b",
  );
});

test("mergeship.toml counts where an input is not set", async () => {
  const project = repo().commit("feat: a");
  writeFileSync(
    join(project.path, "mergeship.toml"),
    'branch = "next"\ntag_prefix = "cat-"\n[publish]\nregistry = "none"\n',
  );
  const runner = startRunner(server);
  const plan = (inputs = {}) =>
    runner.startJob(project.path).use("plan", {
      inputs,
      env: { GITHUB_REPOSITORY: "octo/cat", GITHUB_REF: "refs/heads/next" },
    });
  const { outputs, exitCode } = await plan();
  expect(exitCode).toBe(0);
  expect(outputs).toEqual({
    released: "true",
    version: "1.0.0",
    tag: "cat-1.0.0",
    sha: project.head(),
    bump: "minor",
    previous: "",
    heal: "false",
    "notes-file": join(".mergeship", "notes.md"),
    "plan-file": join(".mergeship", "plan.json"),
  });
  const files = runner.artifacts.get("mergeship-plan");
  expect([...(files?.keys() ?? [])].sort()).toEqual(["notes.md", "plan.json"]);
  expect((await plan({ "tag-prefix": "dog-" })).outputs.tag).toBe("dog-1.0.0");
  expect((await plan({ branch: "main" })).exitCode).toBe(3);
});

// The command is written for a shell of Unix.
test.skipIf(process.platform === "win32")(
  "the notes command does not see the registry token",
  async () => {
    const project = repo().commit("feat: a");
    const manifest = JSON.stringify({ name: "cat", version: "0.0.0" });
    writeFileSync(join(project.path, "package.json"), manifest);
    const token = "npm-token-of-a-test";
    const { log, exitCode } = await startRunner(server)
      .startJob(project.path)
      .use("plan", {
        inputs: {
          branch: "main",
          "registry-token": token,
          "notes-command": "env > seen; echo notes",
        },
        env: { GITHUB_REPOSITORY: "octo/cat", GITHUB_REF: "refs/heads/main" },
      });
    expect(exitCode).toBe(0);
    expect(log).not.toContain(token);
    const seen = readFileSync(join(project.path, "seen"), "utf8");
    expect(seen).toContain("MERGESHIP");
    expect(seen).not.toContain(token);
    expect(server.requests).toContainEqual(
      expect.objectContaining({ path: "/-/whoami", token }),
    );
  },
);

test("finalize reads nothing from the workspace", async () => {
  const state = published();
  server.reset({
    ...state,
    github: { ...state.github, ...released().github },
  });
  const runner = startRunner(server);
  const folder = planned();
  const plan = ["plan.json", "notes.md"].map(
    (name) => [name, readFileSync(join(folder, name), "utf8")] as const,
  );
  runner.artifacts.set("mergeship-plan", new Map(plan));
  const job = runner.startJob();
  const add = (name: string, content: string) =>
    writeFileSync(join(job.workspace, name), content);
  add("mergeship.toml", "this is not TOML");
  add(
    ".env",
    "GITHUB_REPOSITORY=somebody/else\nGITHUB_API_URL=http://127.0.0.1:1\n",
  );
  add("bunfig.toml", 'preload = ["./evil.ts"]\n');
  add("evil.ts", "process.exit(9);\n");
  mkdirSync(join(job.workspace, ".mergeship"));
  add(".mergeship/plan.json", "{}");
  const { exitCode, outputs, log } = await job.use("finalize");
  expect(log).not.toContain("error:");
  expect(exitCode).toBe(0);
  expect(outputs.tag).toBe("v1.3.0");
  expect(outputs["release-url"]).toEndWith("/releases/tag/v1.3.0");
  expect(server.state.github?.["octo/cat"]?.tags?.["v1.3.0"]).toBe(SHA);
});
