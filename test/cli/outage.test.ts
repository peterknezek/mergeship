import { afterAll, afterEach, beforeEach, expect, test } from "bun:test";
import { type Answer, startServer } from "../server/server.ts";
import { mergeshipAt, PACKAGE, repo } from "./helpers.ts";

// These tests wait on purpose. In a file of their own they run beside the others.

const server = startServer();
afterAll(server.stop);
beforeEach(() => server.reset());
afterEach(() => expect(server.writes).toEqual([]));

const plan = (project: ReturnType<typeof repo>) =>
  mergeshipAt(server, project.path, ["plan", "--dry-run"]);

const paths = () => server.requests.map(({ path }) => path);

/** Tagged v1.0.0, with a feature on top, so the next version is 1.1.0. */
const released = () => repo().commit("feat: a").tag("v1.0.0").commit("feat: b");

test("a short outage is no problem", async () => {
  const project = released();
  const versions = { "1.1.0": { gitHead: project.head() } };
  server.reset({ npm: { [PACKAGE]: versions } });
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
  expect(paths().slice(0, 2)).toEqual([`/${PACKAGE}`, `/${PACKAGE}`]);
}, 30_000);
