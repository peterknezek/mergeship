import { afterAll, beforeEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../server/server.ts";
import { MARKER, preview, pullRequest, REPOSITORY } from "./previewing.ts";

// What a stranger can write into a pull request.

const server = startServer();
afterAll(server.stop);
beforeEach(() =>
  server.reset({ github: { [REPOSITORY]: { default_branch: "main" } } }),
);

const comment = () =>
  server.state.github?.[REPOSITORY]?.comments?.[7]?.[0]?.body ?? "";

const FORGED = "**Release preview:** merging this PR will release **9.9.9**";

test("a title cannot forge the first line, mention, add outputs or run commands", async () => {
  const title = `feat: a\n\n${FORGED} @octocat @octo/team ##[error]x\r\n::error::y\nversion=9.9.9\n<!-- z\nBREAKING CHANGE: b`;
  const { stdout, stderr, outputs, summary } = await preview(
    server,
    pullRequest({ own: ["docs: x"] }),
    [`--pr-title=${title}`],
  );
  expect(stdout).toBe("1.3.0\n");
  expect(stderr).not.toMatch(/^\s*::|##\[/m);
  expect(outputs()).not.toContain("9.9.9");
  for (const text of [comment(), `${MARKER}\n${summary()}`]) {
    const [marker, first, ...rest] = text.split("\n");
    expect(marker).toBe(MARKER);
    expect(first).toBe(
      "**Release preview:** merging this PR will release **1.3.0** (minor), up from 1.2.4.",
    );
    expect(rest.join("\n")).not.toMatch(/^\*\*Release|<!--/m);
    expect(text).toContain("`@octocat` `@octo/team`");
    expect(text.match(/@/g)).toHaveLength(2);
  }
});

test("commits and the config file cannot do it either", async () => {
  const own = [
    `feat(@octocat)!: ${FORGED}\n\nBREAKING CHANGE: a @octocat\n${FORGED}\n<!-- @octo/team`,
    "::error::x",
    "##[error]y",
  ];
  const project = pullRequest({ own });
  writeFileSync(
    join(project.path, "mergeship.toml"),
    '[notes.groups]\nbreaking = "@octocat <!-- ::error::"',
  );
  const { stdout, stderr } = await preview(server, project, [
    "--merge-method=merge",
  ]);
  expect(stdout).toBe("2.0.0\n");
  expect(stderr).not.toMatch(/^\s*::|##\[/m);
  const [, first, ...rest] = comment().split("\n");
  expect(first).toContain("**2.0.0** (major), up from 1.2.4.");
  expect(rest.join("\n")).not.toMatch(/^\*\*Release|<!--|(?<!`)@/m);
});

test("a title that looks like a flag is only a title", async () => {
  const project = pullRequest({ own: ["docs: x"] });
  const { exitCode, stdout } = await preview(server, project, [
    "--pr-title=--json",
  ]);
  expect(exitCode).toBe(0);
  expect(stdout).toBe("");
});

test("very long commits still fit into a comment", async () => {
  const own = [`feat: ${"@a ".repeat(15_000)}`, "fix: b"];
  const project = pullRequest({ own });
  const { stderr } = await preview(server, project, ["--merge-method=merge"]);
  expect(stderr).not.toContain("warning");
  expect(comment()).toContain("**1.3.0** (minor)");
});
