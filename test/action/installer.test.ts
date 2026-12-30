import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  type Failure,
  type GitHubRelease,
  type State,
  startServer,
} from "../server/server.ts";
import {
  ASSET,
  ATTESTATION,
  COMMIT,
  HOME_REPOSITORY,
  MERGESHIP,
  onlyTools,
  type Runner,
  recordingCurl,
  released,
  sha256,
  startRunner,
  type Uses,
} from "./running.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset(released()));
afterEach(() => expect(server.writes).toEqual([]));

const EVIL = "#!/bin/sh\necho EVIL RAN\n";
const CHECKSUMS = `${sha256(MERGESHIP)}  ${ASSET}\n`;
const OLD = "d".repeat(40);

/** The shortest way through an action: mergeship runs, and has nothing to do. */
const run = (uses: Uses = {}, runner = startRunner(server)) =>
  runner.startJob().use("publish", {
    inputs: { version: "1.0.0", registry: "none" },
    ...uses,
  });

async function refuses(uses: Uses = {}, runner?: Runner): Promise<string> {
  const { exitCode, outputs, log } = await run(uses, runner);
  expect(log).not.toContain("EVIL RAN");
  expect(log).toContain("mergeship was not run.");
  expect(outputs).toEqual({ published: "" });
  expect(exitCode).toBe(1);
  return log;
}

/** The state after mergeship 1.3.0 was released and these things changed. */
function changed(
  change: (home: {
    tags: Record<string, string>;
    assets: NonNullable<GitHubRelease["assets"]>;
    annotated: Record<string, string>;
  }) => void,
): State {
  const state = released();
  const home = state.github?.[HOME_REPOSITORY];
  const assets = home?.releases?.[0]?.assets ?? {};
  const annotated = {};
  change({ tags: home?.tags ?? {}, assets, annotated });
  if (home) home.annotated = annotated;
  return state;
}

const paths = () => server.requests.map(({ path }) => path);

// Which release belongs to the ref.

for (const [what, ref] of [
  ["the moving major tag", "v1"],
  ["an exact tag", "v1.3.0"],
  ["a commit SHA", COMMIT],
  ["a commit SHA in capital letters", COMMIT.toUpperCase()],
] as const) {
  test(`${what} runs the binary of its own release`, async () => {
    const { exitCode, log, outputs } = await run({ ref });
    expect(log).toContain("mergeship 1.3.0");
    expect(log).toContain("checksum and attestation verified");
    expect(outputs).toEqual({ published: "skipped" });
    expect(exitCode).toBe(0);
  });
}

test("an annotated tag, and a tag on a later page of the list, are found", async () => {
  server.reset(
    changed(({ tags, annotated }) => {
      const own = { ...tags };
      for (const name of Object.keys(tags)) delete tags[name];
      for (let i = 0; i < 100; i++) tags[`v0.${i}.0`] = OLD;
      Object.assign(tags, own, { v1: "object" });
      annotated.object = COMMIT;
    }),
  );
  expect((await run()).log).toContain("mergeship 1.3.0");
});

for (const [what, ref, message] of [
  [
    "an old release without files",
    "v1.2.0",
    "v1.2.0 of peterknezek/mergeship has no GitHub release",
  ],
  ["a tag that does not exist", "v1.4.0", "v1.4.0 is neither a tag"],
  ["a branch", "main", "main is neither a tag"],
  ["a short SHA", COMMIT.slice(0, 7), "nor a full commit SHA"],
  ["a commit that is no release", "e".repeat(40), "is not a release"],
  ["a pattern", "v1.*", "v1.* is neither a tag"],
] as const) {
  test(`${what} is refused, and the latest release is not used instead`, async () => {
    expect(await refuses({ ref })).toContain(message);
    expect(paths().join()).not.toMatch(/download|latest/);
  });
}

test("a major tag on a commit that is no release is refused", async () => {
  server.reset(
    changed(({ tags }) => {
      tags.v1 = "e".repeat(40);
    }),
  );
  expect(await refuses()).toContain(
    "is not a release of peterknezek/mergeship",
  );
});

test("a commit with two release tags is refused, but each tag works", async () => {
  server.reset(
    changed(({ tags }) => {
      tags["v1.2.9"] = COMMIT;
    }),
  );
  expect(await refuses()).toContain("more than one release tag");
  expect((await run({ ref: "v1.3.0" })).exitCode).toBe(0);
});

test("an action that was called by a local path is refused", async () => {
  const github = { action_repository: "", action_ref: "" };
  expect(await refuses({ github })).toContain("local path");
  expect(server.requests).toEqual([]);
});

// The checksum.

test("a changed binary is refused", async () => {
  server.reset(released({ [ASSET]: EVIL }));
  const log = await refuses();
  expect(log).toContain(`The checksum of the file ${ASSET} is ${sha256(EVIL)}`);
});

for (const [what, checksums] of [
  ["another checksum", `${"0".repeat(64)}  ${ASSET}\n`],
  ["no line for the file", `${sha256(MERGESHIP)}  other\n`],
  ["two lines for the file", CHECKSUMS + CHECKSUMS],
  ["something else than a checksum", `*  ${ASSET}\n`],
  ["nothing", ""],
] as const) {
  test(`a checksum file with ${what} is refused`, async () => {
    server.reset(released({ "checksums.txt": checksums }));
    expect(await refuses()).toContain("checksums.txt of v1.3.0");
  });
}

for (const name of [ASSET, "checksums.txt"]) {
  test(`a release without ${name === ASSET ? "the binary" : name} is refused`, async () => {
    server.reset(
      changed(({ assets }) => {
        delete assets[name];
      }),
    );
    expect(await refuses()).toContain(
      `The GitHub release v1.3.0 of ${HOME_REPOSITORY} has no file ${name}`,
    );
  });
}

// The attestation.

test("the attestation is checked for this repository, workflow, branch and commit", async () => {
  const runner = startRunner(server);
  await run({}, runner);
  const [, , file, ...pins] = runner.gh()?.arguments ?? [];
  expect(file).toEndWith(ASSET);
  expect(pins.join(" ")).toBe(
    [
      "--hostname github.com --repo peterknezek/mergeship",
      "--cert-identity https://github.com/peterknezek/mergeship/.github/workflows/release.yml@refs/heads/main",
      `--source-ref refs/heads/main --source-digest ${COMMIT}`,
      "--deny-self-hosted-runners --predicate-type https://slsa.dev/provenance/v1",
    ].join(" "),
  );
});

test("a binary that was replaced together with its checksum is refused", async () => {
  server.reset(
    released({ [ASSET]: EVIL, "checksums.txt": `${sha256(EVIL)}  ${ASSET}\n` }),
  );
  const log = await refuses();
  expect(log).toContain("no valid build attestation");
  // What gh prints cannot be a command for the runner.
  expect(log).toContain("gh: ::set-output");
  expect(log).not.toMatch(/^::/m);
});

test("the real binary of another release is refused", async () => {
  const runner = startRunner(server);
  runner.attest({ ...ATTESTATION, commit: OLD });
  expect(await refuses({}, runner)).toContain("no valid build attestation");
});

const WITHOUT_GH = {
  PATH:
    process.platform === "win32"
      ? ""
      : onlyTools(
          ..."curl jq tr cut mktemp chmod cp mv mkdir shasum sha256sum sh".split(
            " ",
          ),
        ),
};
const testPrograms = test.skipIf(process.platform === "win32");

testPrograms("without gh, a runner of GitHub stops", async () => {
  expect(await refuses({ env: WITHOUT_GH })).toContain("gh) is missing");
});

testPrograms(
  "without gh, a self-hosted runner warns, or stops if asked to",
  async () => {
    const env = { ...WITHOUT_GH, RUNNER_ENVIRONMENT: "self-hosted" };
    const { exitCode, log } = await run({ env });
    expect(log).toContain("warning: The build attestation was not verified");
    expect(exitCode).toBe(0);
    const inputs = { version: "1.0.0", "require-attestation": "true" };
    expect(await refuses({ env, inputs })).toContain("gh) is missing");
    // The checksum counts all the same.
    server.reset(released({ [ASSET]: EVIL }));
    expect(await refuses({ env })).toContain("The checksum of");
  },
);

test("require-attestation must be true or false", async () => {
  const inputs = { version: "1.0.0", "require-attestation": "yes" };
  expect(await refuses({ inputs })).toContain("must be true or false");
});

// The tool cache.

test("a later job uses the cached binary, and verifies it again", async () => {
  const runner = startRunner(server);
  await run({}, runner);
  expect(readFileSync(runner.cached, "utf8")).toBe(MERGESHIP);
  server.reset(released());
  expect((await run({}, runner)).exitCode).toBe(0);
  expect(paths().filter((path) => path.endsWith(ASSET))).toEqual([]);

  runner.attest();
  expect(await refuses({}, runner)).toContain("no valid build attestation");
});

test("a changed binary in the cache is refused", async () => {
  const runner = startRunner(server);
  mkdirSync(dirname(runner.cached), { recursive: true });
  writeFileSync(runner.cached, EVIL);
  expect(await refuses({}, runner)).toContain(
    `mergeship/1.3.0/${ASSET} is ${sha256(EVIL)}`,
  );
});

test("a refused binary does not get into the cache", async () => {
  const runner = startRunner(server);
  runner.attest();
  await refuses({}, runner);
  expect(await Bun.file(runner.cached).exists()).toBe(false);
});

// The token.

test("the token goes to the API and to gh, but not to downloads or the log", async () => {
  const runner = startRunner(server);
  const { log } = await run({}, runner);
  const token = "github-token-of-a-job";
  expect(runner.gh()?.token).toBe(token);
  expect(server.requests.length).toBe(4);
  for (const { path, token: sent } of server.requests)
    expect(sent).toBe(path.startsWith("/repos/") ? token : undefined);
  expect(log).not.toContain(token);
});

testPrograms("the token is in no command line", async () => {
  const runner = startRunner(server);
  const { log } = await run({ programs: recordingCurl() }, runner);
  const token = "github-token-of-a-job";
  expect(log).toContain("curl was called with -q");
  expect(log).not.toContain(token);
  expect(runner.gh()?.arguments.join()).not.toContain(token);
});

test("it works without a token too, as far as GitHub allows it", async () => {
  expect((await run({ github: { token: "" } })).exitCode).toBe(0);
  expect(server.requests.some(({ token }) => token)).toBe(false);
});

test("a token cannot add settings for curl", async () => {
  const token = `x"\nurl = "${server.url}/evil`;
  expect(await refuses({ github: { token } })).toContain("GitHub token");
  expect(server.requests).toEqual([]);
});

// Outages and other machines.

const TAGS = `GET /repos/${HOME_REPOSITORY}/tags`;
for (const [request, answer] of [
  [TAGS, 403],
  [TAGS, { status: 200, body: { message: "no list" } }],
  [`GET /repos/${HOME_REPOSITORY}/releases/*`, 401],
  [`GET /${HOME_REPOSITORY}/releases/download/v1.3.0/${ASSET}`, 403],
] as [string, Failure["answer"]][]) {
  test(`stops when GitHub answers ${JSON.stringify(answer)} to ${request.split("/").at(-1)}`, async () => {
    server.fail(request, answer);
    expect(await refuses()).toContain("GitHub");
  });
}

test("tries again after a short outage", async () => {
  server.fail(TAGS, 502, { times: 1 });
  expect((await run()).exitCode).toBe(0);
});

test("an unknown kind of machine is refused", async () => {
  expect(await refuses({ env: { RUNNER_ARCH: "ARM" } })).toMatch(
    /no mergeship binary for \w+-arm\./,
  );
});

test("a release of another repository does not count", async () => {
  const state = released();
  const home = state.github?.[HOME_REPOSITORY];
  if (home) state.github = { "somebody/fork": home };
  server.reset(state);
  expect(await refuses()).toContain("no repository peterknezek/mergeship");
  const github = { action_repository: "somebody/fork" };
  expect(await refuses({ github })).toContain("no valid build attestation");
});
