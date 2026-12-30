import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { type Comment, startServer } from "../server/server.ts";
import {
  COMMENTS,
  MARKER,
  preview,
  pullRequest,
  REPOSITORY,
  TOKEN,
} from "./previewing.ts";

const server = startServer();
afterAll(server.stop);

let project: ReturnType<typeof pullRequest>;
beforeAll(() => {
  project = pullRequest({ own: ["feat: x"] });
});

const BOT = "github-actions[bot]";
const comment = (id: number, login: string, body = `${MARKER}\nold`) => ({
  id,
  body,
  user: { login },
});
const start = (comments: Comment[] = [], viewer = BOT) =>
  server.reset({
    viewer,
    github: {
      [REPOSITORY]: { default_branch: "main", comments: { 7: comments } },
    },
  });
beforeEach(() => start());

const comments = () => server.state.github?.[REPOSITORY]?.comments?.[7] ?? [];
const run = (title = "feat: x", env = {}) =>
  preview(server, project, [`--pr-title=${title}`], env);

test("one comment shows the summary and is updated in place", async () => {
  const first = await run();
  expect(first.stderr).not.toContain("warning");
  expect(comments()).toEqual([
    comment(1, BOT, `${MARKER}\n${first.summary().trimEnd()}\n`),
  ]);
  expect(server.writes).toEqual([
    {
      method: "POST",
      path: COMMENTS,
      token: TOKEN,
      body: { body: expect.any(String) },
    },
  ]);

  await run("docs: x");
  expect(comments()).toHaveLength(1);
  expect(comments()[0]?.body).toContain('(type "docs")');
  expect(server.writes.map(({ method }) => method)).toEqual(["POST", "PATCH"]);

  await run("docs: x");
  expect(server.writes).toHaveLength(2);
});

for (const viewer of [BOT, "octocat"]) {
  test(`${viewer} never edits the comment of somebody else`, async () => {
    const others = [
      comment(1, "mallory"),
      comment(2, viewer === BOT ? "github-actions" : BOT),
      comment(3, viewer, `See this:\n${MARKER}`),
    ];
    start(others, viewer);
    await run();
    expect(comments()).toEqual([
      ...others,
      comment(4, viewer, expect.stringContaining("**1.3.0**")),
    ]);
    await run("fix: x");
    expect(comments()).toEqual([
      ...others,
      comment(4, viewer, expect.stringContaining("**1.2.5**")),
    ]);
  });
}

test("the comment is found after more than 100 others", async () => {
  const others = Array.from({ length: 120 }, (_, i) =>
    comment(i + 1, "octocat", "Hi"),
  );
  start([...others, comment(121, BOT)]);
  await run();
  expect(server.writes.map(({ method, path }) => `${method} ${path}`)).toEqual([
    `PATCH /repos/${REPOSITORY}/issues/comments/121`,
  ]);
});

test("a comment whose answer was lost is not written twice", async () => {
  server.fail(`POST ${COMMENTS}`, "lost", { times: 1 });
  const { stderr } = await run();
  expect(stderr).not.toContain("warning");
  expect(comments()).toHaveLength(1);
  expect(server.writes).toHaveLength(1);
});

for (const [name, request, before] of [
  ["create", `POST ${COMMENTS}`, []],
  ["update", `PATCH /repos/${REPOSITORY}/*`, [comment(1, BOT)]],
] as const) {
  test(`a read-only token that cannot ${name} a comment is no problem`, async () => {
    start([...before]);
    server.fail(request, {
      status: 403,
      body: { message: "Resource not accessible by integration" },
    });
    const { exitCode, stdout, stderr, summary } = await run();
    expect(exitCode).toBe(0);
    expect(stdout).toBe("1.3.0\n");
    expect(stderr).not.toContain("warning");
    expect(stderr).toContain("only in the job summary");
    expect(summary()).toContain("**1.3.0**");
    expect(comments()).toEqual([...before]);
  });
}

for (const [name, request, answer] of [
  ["is down", "*", 503],
  ["is rate limited", "*", "rate limit"],
  [
    "does not say whose token it is",
    "POST /graphql",
    { status: 200, body: {} },
  ],
  ["refuses the token", "POST /graphql", 401],
  ["shows no comments", `GET ${COMMENTS}`, 500],
  ["answers nonsense", `GET ${COMMENTS}`, { status: 200, body: "x" }],
  ["refuses the comment", `POST ${COMMENTS}`, 422],
  ["loses the comment", `POST ${COMMENTS}`, 502],
] as const) {
  test(`a preview succeeds with a warning when GitHub ${name}`, async () => {
    for (const path of request === "*"
      ? ["GET /repos/*", "POST /graphql"]
      : [request])
      server.fail(path, answer);
    const { exitCode, stdout, stderr, summary } = await run();
    expect(exitCode).toBe(0);
    expect(stdout).toBe("1.3.0\n");
    expect(stderr).toContain("warning: The preview comment");
    expect(stderr).not.toContain(TOKEN);
    expect(summary()).toContain("**1.3.0**");
    expect(comments()).toEqual([]);
  });
}

test("nothing is written without a pull request, a token or a preview", async () => {
  await run("feat: x", { GITHUB_REF: "refs/heads/main" });
  await run("feat: x", { GITHUB_TOKEN: "" });
  await preview(server, project, []);
  expect(server.writes).toEqual([]);
});
