import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Answer, startServer } from "../server/server.ts";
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
  // One request is enough, because every version has a gitHead.
  expect(paths()).toEqual([`/${PACKAGE}`]);
});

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
  expect(server.requests.map(({ token }) => token)).toEqual([TOKEN, TOKEN]);
  server.reset();
  // GitHub Actions passes a secret that does not exist as an empty value.
  expect((await plan(released(), { NPM_TOKEN: "" })).exitCode).toBe(0);
  expect(paths()).toEqual([`/${PACKAGE}`]);
});

test("a registry that needs a token says so", async () => {
  server.fail(`GET /${PACKAGE}`, 401);
  const { exitCode, stderr } = await plan(released());
  expect(exitCode).toBe(3);
  expect(stderr).toContain("NPM_TOKEN");
  expect(stderr).not.toContain("expired");
});

test("a short outage is no problem", async () => {
  const project = released();
  publish({ "1.1.0": project.head() });
  server.fail(`GET /${PACKAGE}`, 503, { times: 1 });
  const again = { status: 429, headers: { "retry-after": "1" } };
  server.fail(`GET /${PACKAGE}`, again, { times: 1 });
  expect((await plan(project.commit("fix: c"))).stdout).toBe("1.1.1\n");
});

const LIMITED = { status: 429, headers: { "retry-after": "3600" } };
for (const [name, answer, message, tries] of [
  ["a lasting outage", 500, "500", 3],
  ["a rate limit", "rate limit", "rate limit", 1],
  ["a long wait", LIMITED, "rate limit", 1],
  ["an unexpected answer", 422, "422", 1],
  ["an answer that is not a package", { status: 200, body: [] }, "", 1],
] as [string, Answer, string, number][]) {
  test(`${name} stops plan with exit code 4`, async () => {
    server.fail(`GET /${PACKAGE}`, answer);
    const { exitCode, stdout, stderr } = await plan(released());
    expect(exitCode).toBe(4);
    expect(stdout).toBe("");
    expect(stderr).toContain(`${server.url}/${PACKAGE}`);
    expect(stderr).toContain(message);
    expect(stderr).toContain("Nothing was changed.");
    expect(paths()).toHaveLength(tries);
  });
}

test("a registry that does not answer is asked again", async () => {
  server.fail(`GET /${PACKAGE}`, "timeout", { times: 1 });
  expect((await plan(released())).stdout).toBe("1.1.0\n");
  expect(paths()).toHaveLength(2);
}, 30_000);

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
