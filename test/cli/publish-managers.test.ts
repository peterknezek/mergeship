import { afterAll, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PackageManager } from "../../src/core/publisher.ts";
import { EXCHANGED_TOKEN, startServer } from "../server/server.ts";
import { tempFolder } from "./helpers.ts";
import {
  isMissing,
  NAME,
  packed,
  project,
  publishAt,
  TOKEN,
  trustedJob,
  type Uploaded,
  uploads,
  VERSION,
  watched,
} from "./publishing.ts";

// Each package manager uploads for real, to the local server.

const server = startServer();
/** Must never get a request. */
const elsewhere = startServer();
afterAll(() => Promise.all([server.stop(), elsewhere.stop()]));
beforeEach(() => {
  server.reset({ npmTokens: [TOKEN] });
  elsewhere.reset();
});

const MANAGERS: PackageManager[] = ["npm", "pnpm", "bun"];
const PLAIN = ["--version", VERSION, "--no-provenance"];

for (const manager of MANAGERS) {
  const real = test.skipIf(isMissing(manager));

  for (const name of [NAME, "cat"]) {
    real(`${manager} publishes ${name} with a token`, async () => {
      const made = project(manager, { name });
      const head = made.head();
      const { exitCode, stdout, stderr } = await publishAt(server, made);
      expect(stderr).toContain(`publisher     ${manager}\n`);
      expect(exitCode).toBe(0);
      expect(stdout).toBe(`${VERSION}\n`);

      const [upload, ...more] = uploads(server);
      expect(more).toEqual([]);
      expect(upload?.token).toBe(TOKEN);
      const body = upload?.body as Uploaded;
      expect(body.access).toBe("public");
      expect(body["dist-tags"]).toEqual({ latest: VERSION });
      expect(body.versions[VERSION]).toMatchObject({ name, gitHead: head });
      const { names, manifest } = await packed(upload);
      expect(names).toContain("package/index.js");
      expect(manifest).toMatchObject({ version: VERSION, gitHead: head });

      // The stamp is in the working copy only.
      expect(made.head()).toBe(head);
      expect(made.git("diff", "--name-only")).toBe("package.json");
    });

    real(`${manager} sends ${name} only to the checked registry`, async () => {
      // Settings of the developer, which mergeship does not refuse, with a login that works.
      const home = tempFolder();
      const other = `${elsewhere.url}/`;
      const login = `${other.replace("http:", "")}:_authToken=other-token`;
      writeFileSync(
        join(home, ".npmrc"),
        `registry=${other}\n@octo:registry=${other}\n${login}\n`,
      );
      writeFileSync(
        join(home, ".bunfig.toml"),
        `[install.scopes]\nocto = { url = "${other}", token = "other-token" }\n`,
      );
      const env = { NPM_TOKEN: TOKEN, HOME: home, USERPROFILE: home };
      const made = project(manager, { name });
      const { exitCode } = await publishAt(server, made, PLAIN, env);
      expect(exitCode).toBe(0);
      expect(uploads(server)).toHaveLength(1);
      expect(elsewhere.requests).toEqual([]);
    });
  }

  for (const name of [NAME, "cat"])
    real(
      `${manager} publishes ${name} past a mirror for installs`,
      async () => {
        const mirror = `${elsewhere.url}/`;
        const made = project(
          manager,
          { name, publishConfig: { registry: `${server.url}/` } },
          {
            ".npmrc": `registry=${mirror}\n`,
            "bunfig.toml": `[install]\nregistry = "${mirror}"\n`,
          },
        );
        const { exitCode } = await publishAt(server, made, PLAIN);
        expect(exitCode).toBe(0);
        expect(uploads(server)).toHaveLength(1);
        expect(elsewhere.requests).toEqual([]);
      },
    );

  real(`${manager} does not send a failed upload again`, async () => {
    server.fail(`PUT /${NAME}`, 503);
    const { exitCode, stderr } = await publishAt(server, project(manager));
    expect(exitCode).toBe(4);
    expect(stderr).toContain("503");
    expect(uploads(server)).toHaveLength(1);
  });

  real.skipIf(process.platform === "win32")(
    `${manager} gets no token on its command line`,
    async () => {
      const { env, commandLines } = watched(manager);
      const made = project(manager);
      await publishAt(server, made, PLAIN, { ...env, NPM_TOKEN: TOKEN });
      expect(uploads(server)[0]?.token).toBe(TOKEN);
      expect(commandLines()).toContain(`--registry=${server.url}/`);
      expect(commandLines()).not.toContain(TOKEN);
    },
  );

  // Bun has settings of its own, and newer versions of pnpm take only logins from this file.
  if (manager === "npm")
    real(`${manager} keeps the settings of the user`, async () => {
      const home = tempFolder();
      const file = join(home, ".npmrc");
      writeFileSync(file, "ignore-scripts=true");
      const scripts = { prepublishOnly: "exit 1" };
      const envs = [
        { HOME: home, USERPROFILE: home },
        { NPM_CONFIG_USERCONFIG: file },
      ];
      for (const env of envs) {
        server.reset();
        const made = project(manager, { scripts });
        const all = { ...env, NPM_TOKEN: TOKEN };
        const { exitCode } = await publishAt(server, made, PLAIN, all);
        expect(exitCode).toBe(0);
        expect(uploads(server)[0]?.token).toBe(TOKEN);
      }
    });

  real(`${manager} publishes a restricted package`, async () => {
    const flags = [...PLAIN, "--access", "restricted"];
    expect((await publishAt(server, project(manager), flags)).exitCode).toBe(0);
    const body = uploads(server)[0]?.body as Uploaded;
    expect(body.access).toBe("restricted");
  });
}

const FIRST_TRUSTED = { npm: "11.5.1", pnpm: "0.0.0", bun: "0.0.0" };
for (const manager of MANAGERS) {
  const missing =
    isMissing(manager, FIRST_TRUSTED[manager]) ||
    isMissing("npm", FIRST_TRUSTED.npm);

  test.skipIf(missing)(
    `${manager} project with trusted publishing`,
    async () => {
      server.reset({
        npmTokens: [],
        trusted: {
          packages: [NAME],
          claims: { repository_visibility: "private" },
        },
      });
      // npm cannot publish a dependency on a workspace, the others must resolve it.
      const workspace = manager !== "npm" && {
        workspaces: ["packages/*"],
        dependencies: { dog: "workspace:*" },
      };
      const made = project(
        manager,
        { ...workspace },
        {
          "packages/dog/package.json": { name: "dog", version: "3.2.1" },
          // As after an install, which pnpm 10 needs.
          "node_modules/dog/package.json": { name: "dog", version: "3.2.1" },
          "pnpm-workspace.yaml": "packages: [packages/*]\n",
        },
      );
      const { exitCode, stderr } = await publishAt(
        server,
        made,
        ["--version", VERSION],
        trustedJob(server),
      );
      expect(stderr).toContain("provenance    off");
      expect(exitCode).toBe(0);
      if (manager === "bun")
        expect(stderr).toContain("npm publishes what bun packs");
      const [upload, ...more] = uploads(server);
      expect(more).toEqual([]);
      expect(upload?.token).toBe(EXCHANGED_TOKEN);
      const { manifest } = await packed(upload);
      expect(manifest.gitHead).toBe(made.head());
      if (workspace) expect(manifest.dependencies.dog).toBe("3.2.1");
    },
  );
}

test.skipIf(isMissing("npm", FIRST_TRUSTED.npm))(
  "trusted publishing works after actions/setup-node with a registry",
  async () => {
    const claims = { repository_visibility: "private" };
    server.reset({ npmTokens: [], trusted: { packages: [NAME], claims } });
    const npmrc = join(tempFolder(), ".npmrc");
    const login = `${server.url.replace("http:", "")}/:_authToken`;
    writeFileSync(
      npmrc,
      `${login}=\${NODE_AUTH_TOKEN}\nregistry=${server.url}/\n`,
    );
    const { exitCode } = await publishAt(
      server,
      project("npm"),
      ["--version", VERSION],
      {
        ...trustedJob(server),
        NPM_CONFIG_USERCONFIG: npmrc,
        NODE_AUTH_TOKEN: "XXXXX-XXXXX-XXXXX-XXXXX",
      },
    );
    expect(exitCode).toBe(0);
    expect(uploads(server).map(({ token }) => token)).toEqual([
      EXCHANGED_TOKEN,
    ]);
  },
);
