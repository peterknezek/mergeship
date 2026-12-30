import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startServer } from "./server.ts";
import { startStandalone } from "./standalone.ts";

const server = startServer();
afterAll(server.stop);

const SHA = "a".repeat(40);

interface Answered {
  status: number;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: every endpoint answers something else
  json(): Promise<any>;
}

function send(
  method: string,
  path: string,
  body?: object,
  token = "t",
): Promise<Answered> {
  return fetch(server.url + path, {
    method,
    headers: { authorization: `Bearer ${token}` },
    ...(body && { body: JSON.stringify(body) }),
  });
}

test("a tag and a GitHub release can be created once, and are recorded", async () => {
  server.reset({ github: { "octo/cat": { default_branch: "main" } } });
  const tag = { ref: "refs/tags/v1.0.0", sha: SHA };
  const create = () => send("POST", "/repos/octo/cat/git/refs", tag);
  expect((await create()).status).toBe(201);
  expect((await create()).status).toBe(422);
  const found = await send("GET", "/repos/octo/cat/git/ref/tags/v1.0.0");
  expect((await found.json()).object.sha).toBe(SHA);

  const byTag = "/repos/octo/cat/releases/tags/v1.0.0";
  const draft = { tag_name: "v1.0.0", name: "v1.0.0", body: "a", draft: true };
  const made = await send("POST", "/repos/octo/cat/releases", draft);
  const { id } = await made.json();
  // GitHub does not find a draft by its tag.
  expect((await send("GET", byTag)).status).toBe(404);
  await send("PATCH", `/repos/octo/cat/releases/${id}`, { draft: false });
  expect(await (await send("GET", byTag)).json()).toMatchObject({
    body: "a",
    draft: false,
  });

  expect(server.writes.map(({ method, path }) => `${method} ${path}`)).toEqual([
    "POST /repos/octo/cat/git/refs",
    "POST /repos/octo/cat/git/refs",
    "POST /repos/octo/cat/releases",
    `PATCH /repos/octo/cat/releases/${id}`,
  ]);
  expect(server.writes[0]?.body).toEqual(tag);
});

test("a version can be published once", async () => {
  server.reset({ npmTokens: ["good"] });
  const upload = {
    name: "@octo/cat",
    versions: { "1.0.0": { version: "1.0.0", gitHead: SHA } },
  };
  const put = (token: string) =>
    send("PUT", "/@octo%2fcat", upload, token).then(({ status }) => status);
  expect(await put("bad")).toBe(401);
  expect(await put("good")).toBe(200);
  expect(await put("good")).toBe(403);
  const entry = await send("GET", "/@octo%2fcat/1.0.0");
  expect((await entry.json()).gitHead).toBe(SHA);
  expect(server.writes).toHaveLength(3);
});

test("a write without a token is refused, but still recorded", async () => {
  server.reset({ github: { "octo/cat": { default_branch: "main" } } });
  const url = `${server.url}/repos/octo/cat/git/refs`;
  expect((await fetch(url, { method: "POST", body: "{}" })).status).toBe(401);
  expect(server.writes).toHaveLength(1);
});

test("fails on demand, for one request and as often as asked", async () => {
  server.reset({ npm: { pkg: {} } });
  const status = async () => (await send("GET", "/pkg")).status;
  for (const answer of [401, 403, 404, 422, 500]) {
    server.fail("GET /pkg", answer, { times: 1 });
    expect(await status()).toBe(answer);
    expect(await status()).toBe(200);
  }
  server.fail("GET /pkg", "rate limit");
  const limited = await send("GET", "/pkg");
  expect(limited.status).toBe(403);
  expect(limited.headers.get("x-ratelimit-remaining")).toBe("0");
  server.reset({ npm: { pkg: {} } });
  server.fail("GET /pkg", "timeout");
  await expect(
    fetch(`${server.url}/pkg`, { signal: AbortSignal.timeout(100) }),
  ).rejects.toThrow("timed out");
});

test("a request it does not know is not mistaken for a missing thing", async () => {
  server.reset({ github: { "octo/cat": { default_branch: "main" } } });
  expect((await send("GET", "/repos/octo/cat/issues")).status).toBe(501);
});

test("a pull request has comments, and GraphQL tells who writes them", async () => {
  server.reset({ github: { "octo/cat": { default_branch: "main" } } });
  const headers = { authorization: "Bearer x" };
  const post = (path: string, body: object) =>
    fetch(server.url + path, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
  const asked = await post("/graphql", { query: "{ viewer { login } }" });
  expect(await asked.json()).toEqual({
    data: { viewer: { login: "github-actions[bot]" } },
  });
  expect(server.writes).toEqual([]);

  const comments = "/repos/octo/cat/issues/7/comments";
  expect((await post(comments, { body: "a" })).status).toBe(201);
  expect((await post(comments, { body: "a".repeat(70_000) })).status).toBe(422);
  expect(await (await send("GET", comments)).json()).toEqual([
    { id: 1, body: "a", user: { login: "github-actions[bot]" } },
  ]);
  expect(server.writes).toHaveLength(2);
});

test("runs on its own, with its state from a file, and prints every write", async () => {
  const folder = mkdtempSync(join(tmpdir(), "mergeship-server-"));
  const file = join(folder, "state.json");
  writeFileSync(
    file,
    JSON.stringify({
      npm: { pkg: { "1.0.0": { gitHead: SHA } } },
      failures: [{ request: "GET /-/whoami", answer: 401 }],
    }),
  );
  const alone = await startStandalone("--state", file, "--host", "0.0.0.0");
  try {
    const entry: Answered = await fetch(`${alone.url}/pkg/1.0.0`);
    expect((await entry.json()).gitHead).toBe(SHA);
    expect((await fetch(`${alone.url}/-/whoami`)).status).toBe(401);
    await fetch(`${alone.url}/pkg`, { method: "PUT", body: "{}" });
    expect(JSON.parse(await alone.nextLine())).toEqual({
      method: "PUT",
      path: "/pkg",
      body: {},
    });
  } finally {
    alone.stop();
    rmSync(folder, { recursive: true });
  }
});

test("tags are listed with their commits, and anyone can download an asset", async () => {
  const release = {
    id: 1,
    tag_name: "v1.0.0",
    name: "v1.0.0",
    body: "",
    draft: false,
    html_url: "",
    assets: { "a.txt": "content" },
  };
  server.reset({
    github: {
      "octo/cat": {
        default_branch: "main",
        tags: { v1: "object", "v1.0.0": SHA },
        annotated: { object: SHA },
        releases: [release],
      },
    },
  });
  const tags = await send("GET", "/repos/octo/cat/tags?per_page=1&page=1");
  expect(await tags.json()).toEqual([{ name: "v1", commit: { sha: SHA } }]);
  const byTag = "/repos/octo/cat/releases/tags/v1.0.0";
  const { assets } = await (await send("GET", byTag)).json();
  expect(assets).toHaveLength(1);
  expect(assets[0].name).toBe("a.txt");
  const file = await fetch(assets[0].browser_download_url);
  expect(await file.text()).toBe("content");
  const url = `${server.url}/octo/cat/releases/download/v1.0.0/b.txt`;
  expect((await fetch(url)).status).toBe(404);
});
