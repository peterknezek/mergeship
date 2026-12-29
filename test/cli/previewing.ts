import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { LocalServer } from "../server/server.ts";
import { mergeshipAt, repo, tempFolder } from "./helpers.ts";

export const REPOSITORY = "octo/cat";
export const TOKEN = "github-token-of-a-test";
export const MARKER = "<!-- mergeship-preview -->";
export const COMMENTS = `/repos/${REPOSITORY}/issues/7/comments`;

/**
 * A checkout like the one GitHub Actions makes for pull request 7: main has moved on since the
 * branch started, and HEAD is a merge commit of both.
 */
export function pullRequest({
  own,
  base = [],
}: {
  /** The messages of the pull request's own commits. */
  own: string[];
  /** The messages of the commits on main since v1.2.4, made after the branch started. */
  base?: string[];
}) {
  const project = repo().commit("feat: a").tag("v1.2.4");
  project.checkout("-b", "topic");
  for (const message of own) project.commit(message);
  const head = project.head();
  project.checkout("main");
  for (const message of base) project.commit(message);
  const baseSha = project.head();
  project.git("update-ref", "refs/remotes/origin/main", baseSha);
  project.checkout("--detach");
  project.git("merge", "--quiet", "--no-ff", "-m", "Merge topic", "topic");
  project.git("branch", "-D", "main", "topic");
  return { ...project, headSha: head, baseSha, mergeSha: project.head() };
}

/** Previews pull request 7 as a workflow does. */
export async function preview(
  server: LocalServer,
  project: { path: string; mergeSha?: string },
  flags: string[],
  env: Record<string, string> = {},
) {
  const folder = tempFolder();
  const [summaryFile, outputFile] = ["summary", "output"].map((name) =>
    join(folder, name),
  ) as [string, string];
  const result = await mergeshipAt(
    server,
    project.path,
    ["plan", "--dry-run", ...flags],
    {
      GITHUB_REPOSITORY: REPOSITORY,
      GITHUB_REF: "refs/pull/7/merge",
      GITHUB_BASE_REF: "main",
      GITHUB_SHA: project.mergeSha ?? "",
      GITHUB_TOKEN: TOKEN,
      GITHUB_STEP_SUMMARY: summaryFile,
      GITHUB_OUTPUT: outputFile,
      ...env,
    },
  );
  return {
    ...result,
    summary: () => readFileSync(summaryFile, "utf8"),
    outputs: () => readFileSync(outputFile, "utf8"),
  };
}
