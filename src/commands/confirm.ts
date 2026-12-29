import { ExitCode, MergeshipError } from "./errors.ts";
import type { Log } from "./log.ts";
import type { PublishedPackage } from "./published.ts";

/**
 * Waits between the looks at the registry, in milliseconds. A version can take a moment to show
 * up. If it takes longer, running finalize again is safe.
 */
const PAUSES = [1000, 2000, 4000, 8000];

/** What the registry says about a version. */
export interface Look {
  found: boolean;
  /** The commit it was built from, if the registry says. */
  source?: string | undefined;
}

export async function lookFor(
  published: PublishedPackage,
  version: string,
): Promise<Look> {
  const found = await published.find(version);
  return found
    ? { found: true, source: await published.sourceOf(found) }
    : { found: false };
}

/** Looks until it has seen enough, or until the pauses are used up. */
export async function awaitVersion(
  name: string,
  look: () => Promise<Look>,
  isEnough: (look: Look) => boolean,
  pauses: readonly number[],
  log: Log,
): Promise<Look> {
  for (const pause of pauses) {
    const seen = await look();
    if (isEnough(seen)) return seen;
    log.info(`waiting       ${name} is not confirmed by the registry yet`);
    await Bun.sleep(pause);
  }
  return look();
}

/** Refuses a version that the registry does not show, or that was built from another commit. */
export async function confirmPublished(
  published: PublishedPackage,
  { version, sha }: { version: string; sha: string },
  log: Log,
): Promise<void> {
  const name = `${published.name}@${version}`;
  const refuse = (what: string, next: string) =>
    new MergeshipError({ exitCode: ExitCode.invariant, what, next });

  const look = () => lookFor(published, version);
  const isEnough = ({ source }: Look) => source !== undefined;
  const { found, source } = await awaitVersion(
    name,
    look,
    isEnough,
    PAUSES,
    log,
  );
  if (source === sha) {
    log.info(`published     ${name}`);
    return;
  }
  if (source !== undefined)
    throw refuse(
      `${name} was built from commit ${source}, not from the planned commit ${sha}.`,
      "Find out how it was published. A tag on the planned commit would name the wrong source.",
    );
  throw found
    ? refuse(
        `The registry does not say which commit ${name} was built from.`,
        "Publish with `mergeship publish`, or run `mergeship stamp` first. If you are sure that this version was built from the planned commit, run finalize once with --no-verify-publish.",
      )
    : refuse(
        `${name} is not on the registry.`,
        "Check the job that publishes. If it succeeded, wait a minute and run finalize again.",
      );
}
