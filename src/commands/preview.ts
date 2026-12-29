import { type Git, openGit } from "../adapters/git.ts";
import { openGitHub } from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import { bumpFor } from "../core/bump.ts";
import { defaultNotes } from "../core/notes.ts";
import {
  type MergeMethod,
  PREVIEW_NOTES_BYTES,
  previewText,
  squashCommit,
  whyElsewhere,
  whyNothing,
} from "../core/preview.ts";
import { printable } from "../core/text.ts";
import { nextRelease } from "../core/version.ts";
import { addSummary, setOutputs } from "./actions.ts";
import { changesOf } from "./changes.ts";
import { logDecision, whyNoRelease } from "./decision-log.ts";
import { ExitCode, MergeshipError } from "./errors.ts";
import { findRelease } from "./last-release.ts";
import type { Log } from "./log.ts";
import {
  type Decision,
  type PlanOptions,
  plannedSha,
  withRepository,
} from "./plan.ts";
import type { Platform } from "./platform.ts";
import {
  checkTagIsFree,
  checkVersionIsNew,
  defaultBranchOfEvent,
} from "./preflight.ts";
import { commentPreview } from "./preview-comment.ts";
import { openPackage } from "./published.ts";

export { MERGE_METHODS, type MergeMethod } from "../core/preview.ts";

export interface PreviewOptions
  extends Omit<PlanOptions, "dryRun" | "planDir"> {
  method: MergeMethod;
  /** What a squash merge makes the header of its commit. */
  title: string;
}

/**
 * Decides what merging a pull request will release. It uses no secret but the GitHub token, runs
 * no command and heals nothing.
 */
export async function preview(options: PreviewOptions): Promise<Decision> {
  const { cwd, settings, platform, log } = options;
  const git = openGit(cwd);
  const github = await withRepository(platform.github, git);
  const head = await plannedSha(git, cwd);

  const release = await releaseBranch(github, settings.branch, log);
  const { baseRef } = github;
  const { decision, text } =
    baseRef !== undefined && release !== undefined && baseRef !== release
      ? elsewhere(head, baseRef, release, log)
      : await decide(git, { ...options, head, release });

  setOutputs(
    platform,
    {
      released: String(decision.released),
      version: decision.version,
      tag: decision.tag,
      sha: head,
      bump: decision.bump,
      previous: decision.previous,
      heal: "false",
      "notes-file": undefined,
      "plan-file": undefined,
    },
    "Nothing was changed.",
  );
  addSummary(platform, `${text}\n`, log);
  await commentPreview(text, github, log);
  return decision;
}

interface Preview {
  decision: Decision;
  /** Markdown. */
  text: string;
}

function elsewhere(
  sha: string,
  target: string,
  release: string,
  log: Log,
): Preview {
  const reason = `No release: the pull request targets ${printable(target)}, not the release branch ${printable(release)}.`;
  log.info(reason);
  return {
    decision: { released: false, reason, bump: "none", sha },
    text: previewText({
      next: undefined,
      bump: "none",
      previous: undefined,
      reason: whyElsewhere(target, release),
      notes: "",
    }),
  };
}

async function decide(
  git: Git,
  {
    cwd,
    settings,
    platform,
    method,
    title,
    log,
    head,
    release,
  }: PreviewOptions & { head: string; release: string | undefined },
): Promise<Preview> {
  const prefix = settings.tag_prefix;
  const { base, tip } = await sidesOf(git, platform.github, { head, release });
  const { registry } = platform;
  const published =
    settings["publish.registry"] === "none"
      ? undefined
      : // Pull requests come from strangers, so the registry token is left out.
        openPackage(cwd, {
          ...platform,
          registry: { ...registry, token: undefined },
        });
  const found = await findRelease(git, { sha: base, prefix, published, log });
  const { last } = found;

  // In the order that git gives them after the merge.
  const before = await git.commits({ from: last?.sha, to: base });
  const own =
    method === "squash"
      ? [squashCommit(title)]
      : await git.commits({ from: base, to: tip }, method);
  const span = { from: last?.sha, to: head };
  const changes = changesOf(span, [...before, ...own]);
  const { range } = changes;
  const bump = bumpFor(range.counted);
  const next = nextRelease(last?.version, bump, prefix);
  logDecision(found, changes, { bump, next }, log);
  const reason = next ? undefined : whyNoRelease(changes, last);
  if (reason !== undefined) log.info(reason);

  if (next) {
    await checkTagIsFree(git, next.tag);
    await checkVersionIsNew(git, { next, sha: base, prefix }, found.passedOver);
  }
  const previous = last?.version.join(".");
  return {
    decision: {
      released: next !== undefined,
      ...(reason !== undefined && { reason }),
      ...next,
      ...(previous !== undefined && { previous }),
      bump,
      sha: head,
    },
    text: previewText({
      next,
      bump,
      previous,
      reason: whyNothing(changes.commits.slice(before.length), range, method),
      // Without a link to the changes, because the new tag does not exist yet.
      notes: next
        ? defaultNotes(range.counted, {
            headings: settings,
            compareUrl: undefined,
            maxBytes: PREVIEW_NOTES_BYTES,
          })
        : "",
    }),
  };
}

/** Undefined if it is not known. That is no reason to fail a pull request. */
async function releaseBranch(
  github: Platform["github"],
  configured: string | undefined,
  log: Log,
): Promise<string | undefined> {
  const { apiUrl, token, repository, baseRef } = github;
  if (configured !== undefined || baseRef === undefined || !repository)
    return configured;
  const named = defaultBranchOfEvent(github);
  if (named !== undefined) return named;
  try {
    return await openGitHub({ url: apiUrl, token, repository }).defaultBranch();
  } catch (error) {
    if (!(error instanceof RequestFailed)) throw error;
    log.warn(
      `${printable(baseRef)} is taken for the release branch, because GitHub does not name the default branch. ${printable(error.message)}`,
    );
    return undefined;
  }
}

/** The newest commit of the base branch, and the newest one of the pull request. */
async function sidesOf(
  git: Git,
  { ref = "", sha, baseRef }: Platform["github"],
  { head, release }: { head: string; release: string | undefined },
): Promise<{ base: string; tip: string }> {
  // GitHub makes this merge commit only to test it. A merge commit of the author stays.
  const isTestMerge = /^refs\/pull\/\d+\/merge$/.test(ref) && head === sha;
  const [mergedInto, merged] = isTestMerge ? await git.parents(head) : [];
  const branch = baseRef ?? release ?? (await git.originBranch());
  const base =
    // First, because the base branch can have moved on since the merge commit was made.
    (branch && (await git.commitOf(`refs/remotes/origin/${branch}`))) ??
    mergedInto ??
    (branch && (await git.commitOf(`refs/heads/${branch}`)));
  if (base) return { base, tip: merged ?? head };
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: branch
      ? `The base branch ${printable(branch)} is not in this clone.`
      : "The base branch of the pull request is not known.",
    next: branch
      ? "Add `fetch-depth: 0` to `actions/checkout`, or fetch the branch."
      : "Name the release branch with --branch or in mergeship.toml.",
  });
}
