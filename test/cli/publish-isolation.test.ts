import { afterAll, beforeEach, expect, test } from "bun:test";
import { homedir } from "node:os";
import type { PackageManager } from "../../src/core/publisher.ts";
import { cleanEnv, mergeship, mergeshipWith } from "./helpers.ts";
import { INSTALLED, isMissing, project, TOKEN, VERSION } from "./publishing.ts";

// What if a test forgets the local server? In the tests every program sends a request for any
// other machine to a proxy that does not exist. Here one listens in its place, writes down who was
// asked for, and hangs up. So these programs do try to reach npm, and do not get past this machine.

const asked: string[] = [];
const proxy = Bun.listen({
  hostname: "127.0.0.1",
  port: 0,
  socket: {
    data(socket, data) {
      asked.push(data.toString().split("\r\n")[0] ?? "");
      socket.end();
    },
  },
});
afterAll(() => proxy.stop(true));
beforeEach(() => {
  asked.length = 0;
});

const address = `http://127.0.0.1:${proxy.port}`;
const REAL = "https://registry.npmjs.org/";
const TRAPPED = "CONNECT registry.npmjs.org:443 HTTP/1.1";

async function run(
  tool: PackageManager,
  args: string[],
  env: Record<string, string> = {},
) {
  const child = Bun.spawn([Bun.which(tool) ?? tool, ...args], {
    cwd: project(tool, { version: VERSION }).path,
    env: { ...cleanEnv(), HTTP_PROXY: address, HTTPS_PROXY: address, ...env },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    // pnpm 11 repeats a read for ever if it is cut off.
    timeout: 5000,
  });
  const [stdout, exitCode] = await Promise.all([
    child.stdout.text(),
    child.exited,
    child.stderr.text(),
  ]);
  return { stdout, exitCode };
}

const NO_RETRY = {
  npm_config_fetch_retries: "0",
  pnpm_config_fetch_retries: "0",
};

for (const tool of ["npm", "pnpm", "bun"] as const) {
  test.skipIf(isMissing(tool))(
    `${tool} cannot reach the real registry`,
    async () => {
      const view = tool === "bun" ? ["pm", "view"] : ["view"];
      const flag = `--registry=${REAL}`;
      const env = { ...NO_RETRY, NPM_CONFIG_REGISTRY: REAL };
      const read = await run(tool, [...view, "npm", flag], env);
      expect(asked).toContain(TRAPPED);
      expect(read.exitCode).not.toBe(0);

      // Only now that a harmless request was caught.
      asked.length = 0;
      const login = "//registry.npmjs.org/:_authToken";
      const write = await run(tool, ["publish", flag], {
        ...env,
        [`npm_config_${login}`]: TOKEN,
        [`pnpm_config_${login}`]: TOKEN,
        BUN_CONFIG_TOKEN: TOKEN,
        ...(tool === "pnpm" && { pnpm_config_git_checks: "false" }),
      });
      expect(asked).toContain(TRAPPED);
      expect(write.exitCode).not.toBe(0);
    },
    30_000,
  );
}

test("mergeship cannot reach the real registry", () => {
  // Without a listener, because `mergeshipWith` blocks this process.
  const { path } = project();
  const env = { NPM_CONFIG_REGISTRY: REAL, NPM_TOKEN: TOKEN };
  const flags = ["publish", "--version", VERSION];
  const { exitCode, stderr } = mergeshipWith(env, path, ...flags);
  expect(exitCode).toBe(4);
  expect(stderr).toContain(REAL);
});

test("no login of the developer is in reach", async () => {
  const { HOME = "", USERPROFILE } = cleanEnv();
  expect(HOME).not.toBe(homedir());
  expect(USERPROFILE).toBe(HOME);
  for (const setting of ["userconfig", "globalconfig"]) {
    if (INSTALLED.npm === undefined) break;
    const { stdout } = await run("npm", ["config", "get", setting]);
    expect(stdout.trim()).toStartWith(HOME);
  }
  const names = Object.keys(cleanEnv()).join("\n");
  expect(names).not.toMatch(/token$|_authtoken/im);
});

test("mergeship without a token has none", () => {
  const flags = ["publish", "--version", VERSION];
  expect(mergeship(project().path, ...flags).exitCode).toBe(3);
});
