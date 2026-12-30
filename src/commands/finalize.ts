import {
  type GitHub,
  type GitHubRelease,
  openGitHub,
} from "../adapters/github.ts";
import { RequestFailed } from "../adapters/http.ts";
import { makeLatest } from "../core/latest.ts";
import { finalizeSummary, healSummary } from "../core/outputs.ts";
import type { HealEntry, Plan } from "../core/schema.ts";
import { printable } from "../core/text.ts";
import { addSummary, setOutputs } from "./actions.ts";
import { confirmPublished } from "./confirm.ts";
import { ExitCode, MergeshipError, remoteFailure } from "./errors.ts";
import type { Log } from "./log.ts";
import { openPlanDir } from "./plan-dir.ts";
import type { Platform } from "./platform.ts";
import { openNamed, type PublishedPackage } from "./published.ts";

export type LatestChoice = "auto" | "true" | "false";

export interface FinalizeOptions {
  /** Where the plan files are. Nothing else is read from the disk. */
  planDir: string;
  platform: Platform;
  /** False to trust that the version was published. */
  verifyPublish: boolean;
  latest: LatestChoice;
  log: Log;
}

/** A release that is recorded in the repository. */
export interface Recorded {
  version: string;
  tag: string;
  sha: string;
  release_url: string;
}

export type Finalized = (
  | { released: false; reason?: string }
  | ({ released: true } & Recorded)
) & {
  /** Oldest first. Missing if there was nothing to heal. */
  healed?: Recorded[];
};

/**
 * Heals the unfinalized releases and then records the planned one. Safe to run again after any
 * failure.
 */
export async function finalize({
  planDir,
  platform,
  verifyPublish,
  latest,
  log,
}: FinalizeOptions): Promise<Finalized> {
  const files = openPlanDir(planDir);
  const plan = files.readPlan();
  const { version, tag, sha, reason, heal } = plan;
  const planned =
    plan.released && version !== undefined && tag !== undefined
      ? { version, tag, sha, notes: files.readNotes() }
      : undefined;
  if (!planned) log.info(printable(reason ?? "There is nothing to release."));
  const nothingNew = {
    released: false,
    ...(reason !== undefined && { reason }),
  } as const;
  if (!planned && heal.length === 0) return nothingNew;

  const { apiUrl } = platform.github;
  const { repository } = plan;
  checkSameRepository(plan, platform);
  const github = openGitHub({
    url: apiUrl,
    token: tokenOf(platform),
    repository,
  });
  // All of them before the first write.
  for (const release of planned ? [...heal, planned] : heal)
    await checkOnBranch(github, release.sha, plan);

  if (!verifyPublish)
    log.warn("It is not checked whether the version was published.");
  const published =
    verifyPublish && plan.package !== null
      ? openNamed(plan.package, {
          ...platform,
          github: { ...platform.github, repository },
        })
      : undefined;
  const tools = { github, published, log };

  const healed: Recorded[] = [];
  for (const release of heal) {
    const { url } = await afterHealing(healed, () =>
      // A healed release is the latest one only if it is the highest, whatever the user wants for
      // the new one.
      finalizeRelease(release, {
        ...tools,
        latest: latest === "false" ? "false" : "auto",
      }),
    );
    healed.push(recorded(release, url));
    addSummary(platform, healSummary(release.tag, url), log);
  }
  const alsoHealed = healed.length > 0 && { healed };
  if (!planned) return { ...nothingNew, ...alsoHealed };

  return afterHealing(healed, async () => {
    const { url } = await finalizeRelease(planned, { ...tools, latest });
    setOutputs(
      platform,
      { tag: planned.tag, "release-url": url },
      `The tag ${printable(planned.tag)} and its GitHub release exist.`,
    );
    addSummary(platform, finalizeSummary(planned.tag, url), log);
    return { released: true, ...recorded(planned, url), ...alsoHealed };
  });
}

function recorded({ version, tag, sha }: HealEntry, url: string): Recorded {
  return { version, tag, sha, release_url: url };
}

/** Adds to an error which releases were healed before it. */
async function afterHealing<T>(
  healed: Recorded[],
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (healed.length === 0 || !(error instanceof MergeshipError)) throw error;
    const { state = "Nothing else was changed.", ...problem } = error.problem;
    const tags = healed.map(({ tag }) => printable(tag)).join(", ");
    throw new MergeshipError({
      ...problem,
      state: `Already healed: ${tags}. ${state}`,
    });
  }
}

export interface ReleaseTools {
  github: GitHub;
  /** Missing if nothing is published, or if that is not to be checked. */
  published: PublishedPackage | undefined;
  latest: LatestChoice;
  log: Log;
}

/**
 * Confirms, tags and presents one release, and skips what is already done. Everything that can be
 * read is read before the first write, so that most failures change nothing.
 */
export async function finalizeRelease(
  release: HealEntry,
  { github, published, latest, log }: ReleaseTools,
): Promise<GitHubRelease> {
  const { tag, sha, notes } = release;
  const name = printable(tag);
  if (published) await confirmPublished(published, release, log);

  const { tagCommit, page, make_latest } = await reading(async () => {
    const tagCommit = await github.tagCommit(tag);
    const page = await github.gitHubReleaseOf(tag);
    const make_latest =
      latest === "auto"
        ? makeLatest(release, await github.latestTag())
        : latest;
    return { tagCommit, page, make_latest };
  });

  if (tagCommit === undefined) {
    checkTagCommit(
      release,
      await writing(github.createTag(tag, sha), {
        what: `the tag ${name}`,
        unclear: `The tag ${name} may have been created. Nothing else was changed.`,
      }),
    );
    log.info(`tag           ${name} created on ${sha}`);
  } else {
    checkTagCommit(release, tagCommit);
    log.info(`tag           ${name} is already there`);
  }

  if (page && (page.body.trim() !== "" || notes.trim() === "")) {
    log.info(`GitHub release ${printable(page.url)} is already there`);
    return page;
  }
  const before = tagCommit === undefined ? `The tag ${name} was created.` : "";
  const what = page
    ? `the notes of the GitHub release ${name}`
    : `the GitHub release ${name}`;
  const missing = page ? "It has no notes yet." : "It has no GitHub release.";
  const written = await writing(
    page
      ? github.addNotes(page, { tag, notes, make_latest })
      : github.createGitHubRelease({ tag, notes, make_latest }),
    {
      what,
      state: before ? `${before} ${missing}` : undefined,
      unclear: `${before} It is not known whether ${what} arrived on GitHub.`,
    },
  );
  log.info(`GitHub release ${printable(written.url)}`);
  return written;
}

function checkTagCommit({ tag, sha }: HealEntry, found: string): void {
  if (found === sha) return;
  throw new MergeshipError({
    exitCode: ExitCode.invariant,
    what: `The tag ${printable(tag)} already exists on commit ${found}, not on the planned commit ${sha}.`,
    next: "mergeship never moves a tag. Find out where it came from, remove or fix it by hand, then run finalize again.",
  });
}

function checkSameRepository(plan: Plan, { github }: Platform): void {
  const { repository } = github;
  if (
    (repository ?? plan.repository).toLowerCase() ===
    plan.repository.toLowerCase()
  )
    return;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: `The plan is for ${plan.repository}, but GITHUB_REPOSITORY is ${repository}.`,
    next: "Name the folder of the right plan with --plan-dir.",
  });
}

function tokenOf({ github: { token } }: Platform): string {
  if (token !== undefined) return token;
  throw new MergeshipError({
    exitCode: ExitCode.usage,
    what: "There is no GITHUB_TOKEN, which finalize needs to create the tag and the GitHub release.",
    next: "Pass a token with `contents: write` as GITHUB_TOKEN.",
  });
}

/** Catches a force push since the plan was made. */
async function checkOnBranch(
  github: GitHub,
  sha: string,
  { branch, repository }: Plan,
): Promise<void> {
  if (await reading(() => github.isOnBranch(sha, branch))) return;
  throw new MergeshipError({
    exitCode: ExitCode.invariant,
    what: `The commit ${sha} is not on the branch ${printable(branch)} of ${printable(repository)}.`,
    next: "Check whether the branch was renamed or force-pushed since the plan was made. If the commit is gone for good, decide by hand what to do with this version.",
  });
}

/** For requests that come before the first write. */
async function reading<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof RequestFailed)) throw error;
    if (error.status !== 401 && error.status !== 403)
      throw remoteFailure(error);
    throw new MergeshipError({
      exitCode: ExitCode.remote,
      what: `GitHub refused a request. ${printable(error.message)}`,
      next: advice(error),
    });
  }
}

/** Explains why something could not be written, and what is there now. */
async function writing<T>(
  write: Promise<T>,
  {
    what,
    state,
    unclear,
  }: {
    what: string;
    /** What was changed before. Missing if nothing was. */
    state?: string | undefined;
    /** The state if nobody knows whether this write happened. */
    unclear: string;
  },
): Promise<T> {
  try {
    return await write;
  } catch (error) {
    if (!(error instanceof RequestFailed)) throw error;
    const left = error.unclear ? unclear.trim() : state;
    throw new MergeshipError({
      exitCode: ExitCode.remote,
      what: `GitHub did not confirm ${what}. ${printable(error.message)}`,
      ...(left !== undefined && { state: left }),
      next: advice(error),
    });
  }
}

function advice({ status, message }: RequestFailed): string {
  const again = "Then run finalize again. It continues where it stopped.";
  if (status === undefined)
    return "Run finalize again later. It continues where it stopped.";
  if (status === 409 || status === 422 || /\brules?\b|protected/i.test(message))
    return `If a ruleset protects the tag, add a GitHub App to its bypass list and pass a token of that app as GITHUB_TOKEN. ${again}`;
  return `Check that the job has \`permissions: contents: write\` and passes its token as GITHUB_TOKEN. ${again}`;
}
