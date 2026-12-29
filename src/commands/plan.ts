import { openGit } from "../adapters/git.ts";
import { bumpFor } from "../core/bump.ts";
import { parse } from "../core/commit.ts";
import type { ParsedCommit } from "../core/schema.ts";
import { type LastRelease, lastRelease, nextRelease } from "../core/version.ts";
import { ExitCode, MergeshipError } from "./errors.ts";

export interface PlanOptions {
  cwd: string;
  tagPrefix: string;
  log: (line: string) => void;
}

/** Decides the next version without changing anything. Undefined means no release. */
export async function plan({
  cwd,
  tagPrefix,
  log,
}: PlanOptions): Promise<string | undefined> {
  const git = openGit(cwd);
  const sha = await plannedSha(git, cwd);
  const last = lastRelease(await git.tagsMergedInto(sha), tagPrefix);
  const commits = (await git.commits({ from: last?.sha, to: sha })).map(parse);
  const bump = bumpFor(commits);
  const next = nextRelease(last?.version, bump, tagPrefix);

  const lines = commits.map(describe);
  log(
    `last release  ${last ? `${last.tag} (${count(commits.length)} ago)` : "none"}`,
  );
  log(`commits       ${lines.join(`\n${" ".repeat(14)}`) || "none"}`);
  log(`bump          ${bump}`);
  log(`next version  ${next?.version ?? "none"}`);

  const ignored = commits.filter((commit) => !commit.conventional);
  if (ignored.length > 0) {
    const verb = ignored.length === 1 ? "is" : "are";
    log(
      `warning: ${count(ignored.length)} ${verb} not conventional and ignored:`,
    );
    for (const commit of ignored) log(`  ${describe(commit)}`);
  }

  if (!next) {
    log(whyNoRelease(commits, last));
    return undefined;
  }

  // A tag in this history would have been the last release, so this one is not.
  if (await git.tagExists(next.tag)) {
    throw new MergeshipError({
      exitCode: ExitCode.preflight,
      what: `The tag ${next.tag} already exists, but not as a release in this history.`,
      next: "Find out where the tag came from, then remove or fix it by hand.",
    });
  }
  return next.version;
}

async function plannedSha(
  git: ReturnType<typeof openGit>,
  cwd: string,
): Promise<string> {
  const checkout = await git.checkout();
  switch (checkout.state) {
    case "ready":
      return checkout.headSha;
    case "shallow":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: "The git history is incomplete, because this is a shallow clone.",
        next: "Add `fetch-depth: 0` to `actions/checkout`, or run `git fetch --unshallow`.",
      });
    case "empty":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: `The repository in ${cwd} has no commits yet.`,
        next: "Commit something first.",
      });
    case "unreadable":
      throw new MergeshipError({
        exitCode: ExitCode.usage,
        what: `Git cannot read a repository in ${cwd}: ${checkout.reason}`,
        next: "Check that git is installed, and name the repository's folder with --cwd.",
      });
  }
}

function count(commits: number): string {
  return commits === 1 ? "1 commit" : `${commits} commits`;
}

/**
 * Commit text is untrusted. Without control characters it cannot drive the terminal. GitHub
 * Actions reads `::error::` at the start of a line and `##[error]` anywhere as commands, so
 * the line starts with the SHA and `##[` is split.
 */
function describe(commit: ParsedCommit): string {
  const header = commit.header
    .replace(/\p{Cc}/gu, "")
    .replaceAll("##[", "## [");
  return `${commit.sha.slice(0, 7)} ${header}`;
}

function whyNoRelease(
  commits: ParsedCommit[],
  last: LastRelease | undefined,
): string {
  const since = last ? ` since ${last.tag}` : "";
  if (commits.length === 0) return `No release: there are no commits${since}.`;
  const types = new Set(
    commits.map((commit) => commit.type ?? "not conventional"),
  );
  const verb = commits.length === 1 ? "is" : "are";
  return `No release: the ${count(commits.length)}${since} ${verb} ${[...types].join(", ")}. This is not an error.`;
}
