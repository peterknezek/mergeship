import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../server/server.ts";
import { mergeshipAt, PACKAGE, repo } from "./helpers.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset());
afterEach(() => expect(server.writes).toEqual([]));

type Project = ReturnType<typeof repo>;

const plan = (
  project: Project,
  env: Record<string, string | undefined> = {},
  ...flags: string[]
) => mergeshipAt(server, project.path, ["plan", "--dry-run", ...flags], env);

const paths = () => server.requests.map(({ path }) => path);

const ELSEWHERE = "e".repeat(40);
const TOKEN = "npm-token-of-a-test";
const REPOSITORY = "octo/cat";

/** Tagged v1.0.0, with a feature on top, so the next version is 1.1.0. */
const released = () => repo().commit("feat: a").tag("v1.0.0").commit("feat: b");

/** Publishes versions of the package, each from the commit given. */
function publish(gitHeads: Record<string, string | undefined>) {
  server.reset({
    npm: {
      [PACKAGE]: Object.fromEntries(
        Object.entries(gitHeads).map(([version, gitHead]) => [
          version,
          { gitHead },
        ]),
      ),
    },
  });
}

const DIGEST = "ab".repeat(64);

/** Publishes 1.1.0 without gitHead, but with a provenance attestation. */
function publishAttested(commit: string) {
  const statement = {
    subject: [{ digest: { sha512: DIGEST } }],
    predicate: {
      buildDefinition: {
        resolvedDependencies: [
          {
            uri: `git+https://github.com/${REPOSITORY}@refs/heads/main`,
            digest: { gitCommit: commit },
          },
        ],
      },
    },
  };
  const predicateType = "https://slsa.dev/provenance/v1";
  const payload = Buffer.from(JSON.stringify(statement)).toString("base64");
  const dist = {
    integrity: `sha512-${Buffer.from(DIGEST, "hex").toString("base64")}`,
    attestations: { provenance: { predicateType } },
  };
  server.reset({
    npm: { [PACKAGE]: { "1.1.0": { dist } } },
    attestations: {
      [`${PACKAGE}@1.1.0`]: {
        attestations: [
          { predicateType, bundle: { dsseEnvelope: { payload } } },
        ],
      },
    },
  });
}

test("a published version without a tag is the last release", async () => {
  const project = released();
  publish({ "1.0.0": ELSEWHERE, "1.1.0": project.head() });
  const { stdout, stderr } = await plan(project.commit("fix: c"));
  expect(stdout).toBe("1.1.1\n");
  expect(stderr).toContain("last release  v1.1.0 (1 commit ago, not tagged)");
  // No more requests are needed, because every version has a gitHead.
  expect(paths()).toEqual([`/${PACKAGE}`, DIST_TAGS]);
});

const DIST_TAGS = `/-/package/${PACKAGE}/dist-tags`;

/** Publishes these versions, of which the cached document does not show the last one yet. */
function publishStale(gitHeads: Record<string, string | undefined>) {
  publish(gitHeads);
  const newest = Object.keys(gitHeads).at(-1) as string;
  server.reset({ ...server.state, stale: { [PACKAGE]: [newest] } });
}

test("a version that the cached document lacks is the last release", async () => {
  const project = released();
  publishStale({ "1.0.0": ELSEWHERE, "1.1.0": project.head() });
  const { stdout, stderr } = await plan(project.commit("fix: c"));
  expect(stdout).toBe("1.1.1\n");
  expect(stderr).toContain("last release  v1.1.0");
});

test("the first release is found although the package looks unpublished", async () => {
  const project = repo().commit("feat: a");
  publishStale({ "1.0.0": project.head() });
  const { stdout } = await plan(project.commit("fix: b"));
  expect(stdout).toBe("1.0.1\n");
});

test("a higher version that the cached document lacks makes a plan out of date", async () => {
  const project = released();
  const old = project.head();
  publishStale({
    "1.0.0": ELSEWHERE,
    "2.0.0": project.commit("feat!: c").head(),
  });
  const { exitCode, stderr } = await plan(project.checkout(old));
  expect(exitCode).toBe(3);
  expect(stderr).toContain(
    "2.0.0 is already released and contains its commits",
  );
});

test("a new version that the registry only names stops plan", async () => {
  const project = released();
  publishStale({ "1.0.0": ELSEWHERE, "1.1.0": project.head() });
  server.fail(`GET /${PACKAGE}/1.1.0`, 404);
  const { exitCode, stdout, stderr } = await plan(project.commit("fix: c"));
  expect(exitCode).toBe(4);
  expect(stdout).toBe("");
  expect(stderr).toContain("names 1.1.0 as the latest version");
  expect(stderr).toContain("Nothing was changed.");
});

for (const answer of [400, 401, 404, 405, 501]) {
  test(`a registry that answers ${answer} for the dist-tags still works`, async () => {
    const project = released();
    publish({ "1.1.0": project.head() });
    server.fail(`GET ${DIST_TAGS}`, answer);
    const { stdout, stderr } = await plan(project.commit("fix: c"));
    expect(stdout).toBe("1.1.1\n");
    expect(stderr).toContain("cannot be checked for newer versions");
    expect(stderr).not.toContain("warning:");
  });
}

for (const latest of ["2.0.0-rc.1", "next", 7]) {
  test(`${latest} as the latest version is not looked at`, async () => {
    const project = released();
    publish({ "1.1.0": project.head() });
    const answer = { status: 200, body: { latest } };
    server.fail(`GET ${DIST_TAGS}`, answer);
    const { stdout } = await plan(project.commit("fix: c"));
    expect(stdout).toBe("1.1.1\n");
    expect(paths()).toHaveLength(2);
  });
}

test("without gitHead, the provenance attestation names the commit", async () => {
  const project = released();
  publishAttested(project.head());
  project.commit("fix: c");
  const env = { GITHUB_REPOSITORY: REPOSITORY };
  expect((await plan(project, env)).stdout).toBe("1.1.1\n");
  // It must be about this repository.
  const other = await plan(project, { GITHUB_REPOSITORY: "octo/other" });
  expect(other.stderr).toContain("1.1.0");
  expect(other.exitCode).toBe(3);
});

for (const answer of [404, 500, 403] as const) {
  test(`an attestation that answers ${answer} stops plan`, async () => {
    const project = released();
    publishAttested(project.head());
    server.fail("GET /-/npm/v1/attestations/*", answer);
    const env = { GITHUB_REPOSITORY: REPOSITORY };
    const result = await plan(project.commit("fix: c"), env);
    expect(result.exitCode).toBe(answer === 403 ? 3 : 4);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(String(answer));
  });
}

test("a version of unknown origin does not count, and is named", async () => {
  publish({ "1.0.5": undefined });
  const { stdout, stderr } = await plan(released());
  expect(stdout).toBe("1.1.0\n");
  expect(stderr).toMatch(/warning: .*1\.0\.5/);
  expect(stderr).toContain("v1.0.5");
});

test("a version from another history does not count", async () => {
  publish({ "1.0.5": ELSEWHERE });
  const { stdout, stderr } = await plan(released());
  expect(stdout).toBe("1.1.0\n");
  expect(stderr).not.toContain("warning:");
});

test("nothing is read when publishing is disabled", async () => {
  const project = released();
  publish({ "1.1.0": project.head(), "9.0.0": ELSEWHERE });
  rmSync(join(project.path, "package.json"));
  writeFileSync(
    join(project.path, "mergeship.toml"),
    'publish.registry = "none"',
  );
  const { stdout } = await plan(project, { NPM_TOKEN: TOKEN });
  expect(stdout).toBe("1.1.0\n");
  expect(server.requests).toEqual([]);
});

test("a scoped package is found, also from a subfolder", async () => {
  const project = released();
  writeFileSync(join(project.path, "package.json"), '{"name":"@octo/cat"}');
  const inner = join(project.path, "src");
  mkdirSync(inner);
  server.reset({
    npm: { "@octo/cat": { "1.1.0": { gitHead: project.head() } } },
  });
  project.commit("fix: c");
  const { stdout } = await mergeshipAt(server, inner, ["plan", "--dry-run"]);
  expect(stdout).toBe("1.1.1\n");
});

test("refuses a version that is taken by another history", async () => {
  publish({ "1.1.0": ELSEWHERE });
  const { exitCode, stdout, stderr } = await plan(released());
  expect(exitCode).toBe(3);
  expect(stdout).toBe("");
  expect(stderr).toContain(
    "1.1.0 already exists on npm and was not published from this history.",
  );
  expect(stderr).toContain("deleted tag");
  expect(stderr).toContain("Nothing was changed.");
});

test("refuses a version that is taken by an unknown commit", async () => {
  publish({ "1.1.0": undefined });
  const { exitCode, stderr } = await plan(released());
  expect(exitCode).toBe(3);
  expect(stderr).toContain("1.1.0 already exists on npm");
  expect(stderr).not.toContain("was not published from this history");
  expect(stderr).toContain("add the tag v1.1.0");
});

for (const newer of ["2.0.0", "1.1.0"]) {
  test(`refuses an old plan after ${newer} was released`, async () => {
    const project = released();
    const old = project.head();
    publish({ "1.0.0": ELSEWHERE, [newer]: project.commit("feat!: c").head() });
    const { exitCode, stdout, stderr } = await plan(project.checkout(old));
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain(
      `1.1.0 was not published because ${newer} is already released and contains its commits.`,
    );
    expect(stderr).toContain(
      "Nothing was changed.\n       No action is needed.",
    );
  });
}

for (const source of [ELSEWHERE, undefined]) {
  test(`refuses a plan below a version ${source ? "from elsewhere" : "of unknown origin"}`, async () => {
    publish({ "2.0.0": source });
    const { exitCode, stderr } = await plan(released());
    expect(exitCode).toBe(3);
    expect(stderr).toContain("error: 1.1.0 is lower than 2.0.0");
    expect(stderr).not.toContain("contains its commits");
    expect(stderr).toContain("Nothing was changed.");
  });
}

test("nothing to release is a success, even below a higher version", async () => {
  publish({ "2.0.0": ELSEWHERE });
  const project = repo().commit("feat: a").tag("v1.0.0").commit("docs: b");
  expect((await plan(project)).exitCode).toBe(0);
});

for (const [name, content, message] of [
  ["missing", undefined, "There is no package.json"],
  ["broken", "{", "is not valid JSON"],
  ["without a name", "{}", "has no `name`"],
  ["private", '{"name":"a","private":true}', "`private: true`"],
] as const) {
  test(`refuses a package.json that is ${name}`, async () => {
    const project = released();
    const file = join(project.path, "package.json");
    if (content === undefined) rmSync(file);
    else writeFileSync(file, content);
    const { exitCode, stderr } = await plan(project);
    expect(exitCode).toBe(3);
    expect(stderr).toContain(message);
    expect(stderr).toContain('registry = "none"');
    expect(stderr).toContain("Nothing was changed.");
    expect(server.requests).toEqual([]);
  });
}

for (const variable of ["NPM_TOKEN", "NODE_AUTH_TOKEN"]) {
  test(`refuses an expired token in ${variable}`, async () => {
    server.reset({ npmTokens: ["another"] });
    const { exitCode, stderr } = await plan(released(), { [variable]: TOKEN });
    expect(exitCode).toBe(3);
    expect(stderr).toContain(
      "The registry rejected the token (401). It may have expired.",
    );
    expect(stderr).toContain("Nothing was changed.");
    expect(stderr).not.toContain(TOKEN);
  });
}

test("accepts a good token, and checks none if there is none", async () => {
  server.reset({ npmTokens: [TOKEN] });
  const good = await plan(released(), { NPM_TOKEN: TOKEN });
  expect(good.stdout).toBe("1.1.0\n");
  expect(server.requests.map(({ token }) => token)).toEqual([
    TOKEN,
    TOKEN,
    TOKEN,
  ]);
  server.reset();
  // GitHub Actions passes a secret that does not exist as an empty value.
  expect((await plan(released(), { NPM_TOKEN: "" })).exitCode).toBe(0);
  expect(paths()).toEqual([`/${PACKAGE}`, DIST_TAGS]);
});

// actions/setup-node exports it if it is given a registry and no token.
for (const variable of ["NPM_TOKEN", "NODE_AUTH_TOKEN"]) {
  test(`the placeholder of actions/setup-node in ${variable} is no token`, async () => {
    server.reset({ npmTokens: [TOKEN] });
    const placeholder = { [variable]: "XXXXX-XXXXX-XXXXX-XXXXX" };
    const { exitCode, stdout } = await plan(released(), placeholder);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("1.1.0\n");
    expect(server.requests.some(({ token }) => token)).toBe(false);
  });
}

test("a token is found next to the placeholder of actions/setup-node", async () => {
  server.reset({ npmTokens: [TOKEN] });
  await plan(released(), {
    NPM_TOKEN: "XXXXX-XXXXX-XXXXX-XXXXX",
    NODE_AUTH_TOKEN: TOKEN,
  });
  expect(server.requests.at(-1)?.token).toBe(TOKEN);
});

test("a registry that needs a token says so", async () => {
  server.fail(`GET /${PACKAGE}`, 401);
  const { exitCode, stderr } = await plan(released());
  expect(exitCode).toBe(3);
  expect(stderr).toContain("NPM_TOKEN");
  expect(stderr).not.toContain("expired");
});

test("the default is the public registry, which no test can reach", async () => {
  const env = { NPM_CONFIG_REGISTRY: undefined };
  const { exitCode, stderr } = await plan(released(), env);
  expect(exitCode).toBe(4);
  expect(stderr).toContain(`https://registry.npmjs.org/${PACKAGE}`);
});

for (const name of ["NPM_CONFIG_REGISTRY", "GITHUB_API_URL"]) {
  test(`refuses an address in ${name} that is not one`, async () => {
    const { exitCode, stderr } = await plan(released(), { [name]: "npmjs" });
    expect(exitCode).toBe(2);
    expect(stderr).toContain(name);
    expect(stderr).toContain("npmjs");
  });
}

test("a password in the registry's address is not printed", async () => {
  const env = { NPM_CONFIG_REGISTRY: "http://octo:hunter2@127.0.0.1:1" };
  const { exitCode, stderr } = await plan(released(), env);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("127.0.0.1:1");
  expect(stderr).not.toContain("hunter2");
});

/** Publishing is disabled, so only the tags tell what was released. */
function unpublished() {
  const project = released();
  const config = '[publish]\nregistry = "none"\n';
  writeFileSync(join(project.path, "mergeship.toml"), config);
  return project;
}

for (const newer of ["v2.0.0", "v1.1.0"]) {
  test(`without a registry, refuses an old plan after ${newer} was tagged`, async () => {
    const project = unpublished();
    const old = project.head();
    project.commit("feat!: c").tag(newer).commit("fix: d");
    const { exitCode, stdout, stderr } = await plan(project.checkout(old));
    expect(exitCode).toBe(3);
    expect(stdout).toBe("");
    expect(stderr).toContain(
      `1.1.0 was not published because ${newer.slice(1)} is already released and contains its commits.`,
    );
    expect(stderr).toContain("No action is needed.");
  });
}

test("a higher tag on an unrelated line of history does not block", async () => {
  const project = unpublished();
  project.checkout("-b", "other", "v1.0.0").commit("feat!: c").tag("v2.0.0");
  const { exitCode, stdout } = await plan(project.checkout("main"));
  expect(exitCode).toBe(0);
  expect(stdout).toBe("1.1.0\n");
});

test("a later tag that is no release tag does not block", async () => {
  const project = unpublished();
  const old = project.head();
  project.commit("docs: c").tag("v9").tag("other-v2.0.0").tag("v2.0.0-rc.1");
  expect((await plan(project.checkout(old))).stdout).toBe("1.1.0\n");
});
