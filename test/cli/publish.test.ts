import { afterAll, beforeEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type State, startServer } from "../server/server.ts";
import { PLAN } from "./finalizing.ts";
import { mergeshipAt, snapshot, tempFolder } from "./helpers.ts";
import {
  isMissing,
  NAME,
  pretending,
  project,
  publishAt,
  TOKEN,
  trustedJob,
  uploads,
  VERSION,
} from "./publishing.ts";

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset({ npmTokens: [TOKEN] }));

const OTHER = "b".repeat(40);
const requests = () =>
  server.requests.map(({ method, path }) => `${method} ${path}`);

type Project = ReturnType<typeof project>;

/** Runs publish, and asserts that it refused without a trace. */
async function refused(
  made: Project,
  flags?: string[],
  env?: Record<string, string | undefined>,
) {
  const before = snapshot(made.path);
  const result = await publishAt(server, made, flags, env);
  expect(snapshot(made.path)).toEqual(before);
  expect(uploads(server)).toEqual([]);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("Nothing was changed.");
  return result;
}

function withPlan(made: Project, plan: object = {}): string {
  const folder = join(made.path, ".mergeship");
  mkdirSync(folder, { recursive: true });
  const content = { ...PLAN, sha: made.head(), package: NAME, ...plan };
  writeFileSync(join(folder, "plan.json"), JSON.stringify(content));
  return folder;
}

// The order in section 9 of the guide.

test("checks, stamps, publishes and confirms, in this order", async () => {
  const made = project();
  const output = join(tempFolder(), "output");
  const summary = join(tempFolder(), "summary");
  withPlan(made);
  const { exitCode, stdout } = await publishAt(server, made, ["--json"], {
    NPM_TOKEN: TOKEN,
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
  });
  expect(exitCode).toBe(0);
  expect(JSON.parse(stdout)).toEqual({
    published: true,
    name: NAME,
    version: VERSION,
    sha: made.head(),
  });
  const made_ = requests();
  expect(made_.slice(0, 4)).toEqual([
    `GET /${NAME}/${VERSION}`,
    `GET /${NAME}`,
    `GET /-/package/${NAME}/dist-tags`,
    "GET /-/whoami",
  ]);
  expect(made_.slice(-2)).toEqual([`PUT /${NAME}`, `GET /${NAME}/${VERSION}`]);
  expect(readFileSync(output, "utf8")).toMatch(/^published<<(.+)\ntrue\n\1\n$/);
  expect(readFileSync(summary, "utf8")).toContain(VERSION);
});

test("a version that is already published from this commit is a success", async () => {
  const made = project();
  const output = join(tempFolder(), "output");
  // Also if a higher version came later, and without any identity.
  server.reset({
    npm: { [NAME]: { [VERSION]: { gitHead: made.head() }, "2.0.0": {} } },
  });
  const before = snapshot(made.path);
  const { exitCode, stdout, stderr } = await publishAt(
    server,
    made,
    ["--version", VERSION],
    { GITHUB_OUTPUT: output },
  );
  expect(exitCode).toBe(0);
  expect(stdout).toBe(`${VERSION}\n`);
  expect(stderr).toContain("already");
  expect(requests()).toEqual([`GET /${NAME}/${VERSION}`]);
  expect(snapshot(made.path)).toEqual(before);
  expect(readFileSync(output, "utf8")).toContain("\nskipped\n");
});

for (const [name, entry, message] of [
  ["another commit", { gitHead: OTHER }, `built from commit ${OTHER}`],
  ["an unknown commit", {}, "does not say which commit"],
] as const) {
  test(`a version that is published from ${name} is refused`, async () => {
    server.reset({ npm: { [NAME]: { [VERSION]: entry } } });
    const { exitCode, stderr } = await refused(project());
    expect(exitCode).toBe(5);
    expect(stderr).toContain(message);
  });
}

// The failure table in section 11 of the guide.

test("row 14: an old pipeline is refused after a higher release", async () => {
  server.reset({ npm: { [NAME]: { "2.0.0": { gitHead: OTHER } } } });
  const { exitCode, stderr } = await refused(project());
  expect(exitCode).toBe(5);
  expect(stderr).toContain("2.0.0 is already released");
  // Not even the token is looked at.
  expect(requests()).not.toContain("GET /-/whoami");
});

test("row 14: also if the cached document does not show the higher release", async () => {
  server.reset({
    npm: { [NAME]: { "1.2.9": {}, "2.0.0": { gitHead: OTHER } } },
    stale: { [NAME]: ["2.0.0"] },
  });
  const { exitCode, stderr } = await refused(project());
  expect(exitCode).toBe(5);
  expect(stderr).toContain("2.0.0 is already released");
});

test("a version that arrived but is not shown yet is not sent again", async () => {
  const made = project();
  server.reset({
    npm: { [NAME]: { [VERSION]: { gitHead: made.head() } } },
    stale: { [NAME]: [VERSION] },
  });
  server.fail(`GET /${NAME}/${VERSION}`, 404);
  const { exitCode, stderr } = await refused(made);
  expect(exitCode).toBe(4);
  expect(stderr).toContain(`names ${VERSION} as the latest version`);
});

test("a lower or an unstable version does not make a plan out of date", async () => {
  server.reset({ npm: { [NAME]: { "1.2.9": {}, "2.0.0-rc.1": {} } } });
  expect((await publishAt(server, project())).exitCode).toBe(0);
});

test("row 5: a rejected token leaves no trace, and a new one completes", async () => {
  const made = project();
  const { exitCode, stderr } = await refused(made, undefined, {
    NPM_TOKEN: "expired-token",
  });
  expect(exitCode).toBe(3);
  expect(stderr).toContain("rejected the token (401)");
  expect(server.writes).toEqual([]);
  expect((await publishAt(server, made)).exitCode).toBe(0);
});

test("row 5: without any identity nothing is tried", async () => {
  const { exitCode, stderr } = await refused(project(), undefined, {});
  expect(exitCode).toBe(3);
  expect(stderr).toContain("id-token: write");
  expect(stderr).toContain("NPM_TOKEN");
  expect(server.writes).toEqual([]);
});

const EXCHANGE = `POST /-/npm/v1/oidc/token/exchange/package/${NAME}`;

for (const [name, state, exitCode, message] of [
  ["GitHub gives no ID token", {}, 3, "no ID token (401)"],
  [
    "the workflow is not a trusted publisher",
    { trusted: { packages: ["dog"] } },
    3,
    "does not trust this workflow",
  ],
  [
    "the exchange is down",
    {
      trusted: { packages: [NAME] },
      failures: [{ request: EXCHANGE, answer: 503 }],
    },
    4,
    "503",
  ],
] as [string, State, number, string][]) {
  test(`row 5: trusted publishing leaves no trace if ${name}`, async () => {
    server.reset(state);
    const flags = ["--version", VERSION];
    const result = await refused(project(), flags, trustedJob(server));
    expect(result.exitCode).toBe(exitCode);
    expect(result.stderr).toContain(message);
  });
}

test("the ID token is asked for the registry it is sent to", async () => {
  server.reset({ trusted: { packages: [] } });
  await refused(project(), undefined, trustedJob(server));
  // The local server accepts only an ID token with the audience npm:127.0.0.1.
  expect(server.requests.at(-1)).toMatchObject({
    method: "POST",
    path: `/-/npm/v1/oidc/token/exchange/package/${NAME}`,
  });
  expect(requests().at(-2)).toBe("GET /id-token");
});

for (const request of [
  `GET /${NAME}/${VERSION}`,
  `GET /${NAME}`,
  `GET /-/package/${NAME}/dist-tags`,
  "GET /-/whoami",
]) {
  test(`row 6: the registry is down for ${request}`, async () => {
    server.fail(request, 503, { times: 3 });
    const made = project();
    const { exitCode, stderr } = await refused(made);
    expect(exitCode).toBe(4);
    expect(stderr).toContain("503");
    expect((await publishAt(server, made)).exitCode).toBe(0);
  });
}

test("row 6: the upload is refused, and a re-run completes", async () => {
  server.fail(`PUT /${NAME}`, 503, { times: 1 });
  const made = project();
  const { exitCode, stdout, stderr } = await publishAt(server, made);
  expect(exitCode).toBe(4);
  expect(stdout).toBe("");
  expect(stderr).toContain(`does not show ${NAME}@${VERSION}`);
  expect(stderr).toContain("Only the working copy was stamped.");
  expect(stderr).not.toContain("Nothing was changed.");
  expect(uploads(server)).toHaveLength(1);
  expect((await publishAt(server, made)).exitCode).toBe(0);
});

test("row 7: the upload arrived but failed, and a re-run succeeds", async () => {
  server.fail(`PUT /${NAME}`, "lost", { times: 1 });
  const made = project();
  const { exitCode, stderr } = await publishAt(server, made);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("is on the registry all the same");
  const again = await publishAt(server, made);
  expect(again.exitCode).toBe(0);
  expect(again.stdout).toBe(`${VERSION}\n`);
  expect(uploads(server)).toHaveLength(1);
});

test("another run was faster", async () => {
  const look = `GET /${NAME}/${VERSION}`;
  server.reset({ npm: { [NAME]: { [VERSION]: { gitHead: OTHER } } } });
  server.fail(look, 404, { times: 1 });
  const { exitCode, stderr } = await publishAt(server, project());
  expect(exitCode).toBe(4);
  expect(stderr).toContain("not from this commit");
  expect(stderr).toContain("concurrency");
});

test("a version that is not visible at once is awaited", async () => {
  // The first look is the one before the upload.
  server.fail(`GET /${NAME}/${VERSION}`, 404, { times: 2 });
  const { exitCode, stderr } = await publishAt(server, project());
  expect(exitCode).toBe(0);
  expect(stderr).toContain("waiting");
  expect(uploads(server)).toHaveLength(1);
});

test("a registry that drops the commit is not confirmed", async () => {
  const look = `GET /${NAME}/${VERSION}`;
  server.fail(look, 404, { times: 1 });
  server.fail(look, { status: 200, body: { name: NAME, version: VERSION } });
  const { exitCode, stderr } = await publishAt(server, project());
  expect(exitCode).toBe(5);
  expect(stderr).toContain("does not say which commit");
  expect(stderr).toContain("was uploaded");
  expect(stderr).not.toContain("Nothing was changed.");
});

// What is published.

test("a plan for another commit is refused", async () => {
  const made = project();
  withPlan(made, { sha: OTHER });
  const { exitCode, stderr } = await refused(made, []);
  expect(exitCode).toBe(5);
  expect(stderr).toContain(OTHER);
  expect(server.requests).toEqual([]);
});

for (const [name, plan] of [
  ["another package", { package: "dog" }],
  ["a project that is not published", { package: null }],
] as const) {
  test(`a plan for ${name} is refused`, async () => {
    const made = project();
    withPlan(made, plan);
    const { exitCode, stderr } = await refused(made, []);
    expect(exitCode).toBe(2);
    expect(stderr).toContain("The plan is for");
  });
}

test("a missing plan, or one of another version of mergeship, is refused", async () => {
  const made = project();
  const missing = await refused(made, []);
  expect(missing.exitCode).toBe(2);
  expect(missing.stderr).toContain("There is no plan");
  withPlan(made, { schema_version: 2 });
  const unknown = await refused(made, []);
  expect(unknown.exitCode).toBe(2);
  expect(unknown.stderr).toContain("schema_version");
});

for (const [name, plan, flags] of [
  ["the plan has no release", { released: false, reason: "Only docs." }, []],
  ["publishing is disabled", {}, ["--registry", "none"]],
] as const) {
  test(`does nothing if ${name}`, async () => {
    const made = project();
    withPlan(made, plan);
    const before = snapshot(made.path);
    const { exitCode, stdout } = await publishAt(server, made, [...flags]);
    expect(exitCode).toBe(0);
    expect(stdout).toBe("");
    expect(server.requests).toEqual([]);
    expect(snapshot(made.path)).toEqual(before);
  });
}

for (const version of ["v1.3.0", "1.3.0-rc.1", "latest"]) {
  test(`--version ${version} is refused`, async () => {
    const result = await refused(project(), ["--version", version]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(version);
  });
}

test("a private package is refused", async () => {
  const { exitCode, stderr } = await refused(project("npm", { private: true }));
  expect(exitCode).toBe(3);
  expect(stderr).toContain("private: true");
});

// The registry is the same everywhere.

const ELSEWHERE = "https://npm.example.com/";
for (const [source, manifest, files] of [
  [".npmrc", {}, { ".npmrc": `registry=${ELSEWHERE}\n` }],
  [".npmrc", {}, { ".npmrc": `@octo:registry=${ELSEWHERE}\n` }],
  ["publishConfig", { publishConfig: { registry: ELSEWHERE } }, {}],
  ["publishConfig", { publishConfig: { "@octo:registry": ELSEWHERE } }, {}],
  [
    "bunfig.toml",
    {},
    { "bunfig.toml": `[install.scopes]\nocto = "${ELSEWHERE}"\n` },
  ],
  [
    "pnpm-workspace.yaml",
    {},
    { "pnpm-workspace.yaml": `registries:\n  "@octo": ${ELSEWHERE}\n` },
  ],
  ["pnpm-workspace.yaml", {}, { "pnpm-workspace.yaml": "registries: [" }],
] as const) {
  const what = JSON.stringify({ ...manifest, ...files });
  test(`plan and publish refuse another registry: ${what}`, async () => {
    const made = project("npm", manifest, files);
    const { exitCode, stderr } = await refused(made);
    expect(exitCode).toBe(2);
    expect(stderr).toContain(source);
    if (!what.includes("registries: [")) {
      expect(stderr).toContain(ELSEWHERE);
      expect(stderr).toContain(server.url);
      expect(stderr).toContain("NPM_CONFIG_REGISTRY");
    }
    const plan = await mergeshipAt(server, made.path, ["plan", "--dry-run"]);
    expect(plan.exitCode).toBe(2);
    expect(plan.stderr).toContain(source);
    expect(server.requests).toEqual([]);
  });
}

test("a mirror for installs is refused with the setting that helps", async () => {
  const advice = `"publishConfig": { "registry": "${server.url}/" }`;
  const mirror = { ".npmrc": `registry=${ELSEWHERE}\n` };
  const general = await refused(project("npm", {}, mirror));
  expect(general.exitCode).toBe(2);
  expect(general.stderr).toContain(advice);
  const helped = { publishConfig: { registry: `${server.url}/` } };
  const { exitCode } = await publishAt(server, project("npm", helped, mirror));
  expect(exitCode).toBe(0);

  // It does not help against a setting for the scope.
  const scoped = { ".npmrc": `@octo:registry=${ELSEWHERE}\n` };
  const { stderr } = await publishAt(server, project("npm", {}, scoped));
  expect(stderr).not.toContain("publishConfig");
});

test("settings that name the same registry are fine", async () => {
  const address = `${server.url}/`;
  const made = project(
    "npm",
    { publishConfig: { registry: address, "@octo:registry": server.url } },
    { ".npmrc": `registry=\${MY_REGISTRY}\n` },
  );
  const env = { NPM_TOKEN: TOKEN, MY_REGISTRY: address };
  expect((await publishAt(server, made, undefined, env)).exitCode).toBe(0);
});

// Which program publishes.

test("the package manager must be clear, and can be named", async () => {
  const made = project("npm", {}, { "pnpm-lock.yaml": "" });
  const { exitCode, stderr } = await refused(made);
  expect(exitCode).toBe(2);
  expect(stderr).toContain("pnpm-lock.yaml and package-lock.json");
  const flags = ["--version", VERSION, "--package-manager", "npm"];
  expect((await publishAt(server, made, flags)).exitCode).toBe(0);
});

const posix = test.skipIf(process.platform === "win32");

posix(
  "an npm without trusted publishing is refused before the stamp",
  async () => {
    server.reset({ trusted: { packages: [NAME] } });
    const env = { ...trustedJob(server), ...pretending("npm", "10.9.4") };
    for (const manager of ["npm", "bun"] as const) {
      const { exitCode, stderr } = await refused(
        project(manager),
        undefined,
        env,
      );
      expect(exitCode).toBe(2);
      expect(stderr).toContain("npm 10.9.4 has no trusted publishing");
      expect(stderr).toContain("11.5.1");
    }
  },
);

test("scripts that the fallback to npm leaves out are named", async () => {
  server.reset({ trusted: { packages: [NAME] } });
  const scripts = { prepublishOnly: "exit 1", prepack: "echo packing" };
  const made = project("bun", { scripts });
  if (isMissing("npm", "11.5.1")) return;
  const flags = ["--version", VERSION];
  const result = await publishAt(server, made, flags, trustedJob(server));
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toMatch(/warning: These scripts.*: prepublishOnly\./);
});

test("a package that cannot be packed is not published", async () => {
  server.reset({ trusted: { packages: [NAME] } });
  const made = project("bun", { scripts: { prepack: "exit 7" } });
  if (isMissing("npm", "11.5.1")) return;
  const flags = ["--version", VERSION];
  const result = await publishAt(server, made, flags, trustedJob(server));
  expect(result.exitCode).toBe(2);
  expect(result.stderr).toContain("could not be packed");
  expect(uploads(server)).toEqual([]);
});

// Provenance. It needs the real Sigstore, so these stop where npm asks GitHub for the ID token
// that Sigstore takes. npm cannot use the one it gets here.

const PUBLIC = { repository_visibility: "public" };
const askedForProvenance = () =>
  requests().filter((request) => request === "GET /id-token").length;
const withProvenance = test.skipIf(isMissing("npm", "11.5.1"));

withProvenance(
  "provenance is on in a public repository, with a token too",
  async () => {
    server.reset({
      npmTokens: [TOKEN],
      trusted: { packages: [], claims: PUBLIC },
    });
    const env = { ...trustedJob(server), NPM_TOKEN: TOKEN };
    const { exitCode, stderr } = await publishAt(
      server,
      project(),
      undefined,
      env,
    );
    expect(exitCode).toBe(4);
    // mergeship, npm for its own trusted publishing, and npm for Sigstore.
    expect(askedForProvenance()).toBe(3);
    expect(uploads(server)).toEqual([]);
    // npm prints the ID token.
    expect(stderr).toContain("***");
    expect(stderr).not.toMatch(/eyJ[\w-]+\.eyJ/);
  },
);

withProvenance(
  "--no-provenance turns it off, also with trusted publishing",
  async () => {
    server.reset({
      trusted: { packages: [NAME], claims: PUBLIC, publicPackage: true },
    });
    const env = trustedJob(server);
    const flags = ["--version", VERSION];
    expect((await publishAt(server, project(), flags, env)).exitCode).toBe(4);
    expect(uploads(server)).toEqual([]);
    flags.push("--no-provenance");
    expect((await publishAt(server, project(), flags, env)).exitCode).toBe(0);
    expect(uploads(server)).toHaveLength(1);
  },
);

// Secrets and untrusted text.

test("the token is masked in what a script prints, and in no file", async () => {
  const made = project("npm", {
    scripts: { prepublishOnly: "node -p process.env.NPM_TOKEN" },
  });
  const flags = ["--version", VERSION, "--verbose"];
  const { exitCode, stderr } = await publishAt(server, made, flags);
  expect(exitCode).toBe(0);
  expect(stderr).toContain("npm: ***");
  expect(stderr).not.toContain(TOKEN);
  expect(made.read("package.json")).not.toContain(TOKEN);
});

test("text from the project cannot pose as a command to GitHub Actions", async () => {
  const made = project("npm", {
    scripts: {
      prepublishOnly: `node -e "console.log('::error::x'); console.log('##[error]y'); process.exit(1)"`,
    },
  });
  const { exitCode, stderr } = await publishAt(server, made);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("npm: ::error::x");
  expect(stderr).not.toMatch(/^\s*::|##\[/m);
});
