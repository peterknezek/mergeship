import { expect, test } from "bun:test";
import { type State, startServer } from "../server/server.ts";
import {
  API,
  CREATE_RELEASE,
  CREATE_TAG,
  finalizeAt,
  NAME,
  planned,
  published,
  SHA,
} from "./finalizing.ts";

// These tests wait on purpose, so they run at the same time, each with its own server.

type Server = ReturnType<typeof startServer>;

function slow(
  name: string,
  state: State,
  run: (server: Server) => Promise<void>,
) {
  test.concurrent(name, async () => {
    const server = startServer({ state });
    try {
      await run(server);
    } finally {
      server.stop();
    }
  }, 40_000);
}

const TAG = `POST ${API}/git/refs`;
const RELEASE = `POST ${API}/releases`;
const VERSION = `GET /${NAME}/1.3.0`;

slow("a version that is not visible yet is awaited", published(), async (s) => {
  s.fail(VERSION, 404, { times: 2 });
  expect((await finalizeAt(s, planned())).exitCode).toBe(0);
  expect(s.writes).toHaveLength(2);
});

for (const [name, versions, message] of [
  ["never becomes visible", {}, "is not on the registry"],
  ["does not name its commit", { "1.3.0": {} }, "does not say which commit"],
] as const) {
  slow(
    `refuses a version that ${name}`,
    { ...published(), npm: { [NAME]: versions } },
    async (s) => {
      const { exitCode, stderr } = await finalizeAt(s, planned());
      expect(exitCode).toBe(5);
      expect(stderr).toContain(`${NAME}@1.3.0`);
      expect(stderr).toContain(message);
      expect(stderr).toContain("Nothing was changed.");
      expect(s.writes).toEqual([]);
    },
  );
}

slow("writes that were done are not repeated", published(), async (s) => {
  s.fail(TAG, "lost");
  s.fail(RELEASE, "lost");
  const { exitCode, stdout } = await finalizeAt(s, planned());
  expect(exitCode).toBe(0);
  expect(stdout).toContain("/releases/tag/v1.3.0");
  expect(s.writes).toEqual([CREATE_TAG, CREATE_RELEASE]);
});

slow("writes that were not done are repeated", published(), async (s) => {
  s.fail(TAG, 502, { times: 1 });
  s.fail(RELEASE, 502, { times: 1 });
  expect((await finalizeAt(s, planned())).exitCode).toBe(0);
  expect(s.writes).toEqual([
    CREATE_TAG,
    CREATE_TAG,
    CREATE_RELEASE,
    CREATE_RELEASE,
  ]);
  // After a lost answer it looks first.
  const requests = s.requests.map(({ method, path }) => `${method} ${path}`);
  const first = requests.indexOf(TAG);
  expect(requests[first + 1]).toBe(`GET ${API}/git/ref/tags/v1.3.0`);
});

slow("a write that GitHub limits is sent again", published(), async (s) => {
  const answer = { status: 429, headers: { "retry-after": "1" } };
  s.fail(TAG, answer, { times: 1 });
  expect((await finalizeAt(s, planned())).exitCode).toBe(0);
  expect(s.writes).toHaveLength(3);
});

slow("GitHub is down before the tag", published(), async (s) => {
  s.fail(TAG, 503, { times: 3 });
  const folder = planned();
  const { exitCode, stderr } = await finalizeAt(s, folder);
  expect(exitCode).toBe(4);
  expect(stderr).toContain("503");
  expect(stderr).toContain("Nothing was changed.");
  expect(s.state.github?.["octo/cat"]?.tags).toEqual({});

  expect((await finalizeAt(s, folder)).exitCode).toBe(0);
  expect(s.writes.slice(-2)).toEqual([CREATE_TAG, CREATE_RELEASE]);
});

slow(
  "a re-run completes a release without its page",
  published(),
  async (s) => {
    s.fail(RELEASE, 503, { times: 3 });
    const folder = planned();
    const { exitCode, stderr } = await finalizeAt(s, folder);
    expect(exitCode).toBe(4);
    expect(stderr).toContain("The tag v1.3.0 was created");
    expect(stderr).not.toContain("Nothing was changed.");
    expect(s.state.github?.["octo/cat"]?.tags).toEqual({ "v1.3.0": SHA });

    expect((await finalizeAt(s, folder)).exitCode).toBe(0);
    expect(s.writes.at(-1)).toEqual(CREATE_RELEASE);
  },
);

slow(
  "says so if it cannot tell whether the tag exists",
  published(),
  async (s) => {
    s.fail(`GET ${API}/git/ref/tags/v1.3.0`, 404, { times: 1 });
    s.fail(`GET ${API}/git/ref/tags/v1.3.0`, 500);
    s.fail(TAG, "lost");
    const { exitCode, stderr } = await finalizeAt(s, planned());
    expect(exitCode).toBe(4);
    expect(stderr).toContain("may have been created");
    expect(stderr).not.toContain("Nothing was changed.");
    expect(s.writes).toEqual([CREATE_TAG]);
  },
);

slow("a registry that is down stops finalize", published(), async (s) => {
  s.fail(VERSION, 503);
  const { exitCode, stderr } = await finalizeAt(s, planned());
  expect(exitCode).toBe(4);
  expect(stderr).toContain("Nothing was changed.");
  expect(s.writes).toEqual([]);
});
