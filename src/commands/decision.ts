import type { Plan } from "../core/schema.ts";
import type { Release } from "../core/version.ts";
import { setOutputs } from "./actions.ts";
import type { Platform } from "./platform.ts";

/** The part of the plan that says what is released. */
export type Decision = Pick<
  Plan,
  "released" | "reason" | "version" | "previous" | "bump" | "tag" | "sha"
>;

export function decisionOf({
  next,
  reason,
  last,
  bump,
  sha,
}: Pick<Decision, "bump" | "sha"> & {
  next: { version: string; tag: string } | undefined;
  /** Why there is no release. Missing if there is one. */
  reason: string | undefined;
  last: Release | undefined;
}): Decision {
  return {
    released: next !== undefined,
    ...(reason !== undefined && { reason }),
    ...next,
    ...(last && { previous: last.version.join(".") }),
    bump,
    sha,
  };
}

/** Sets the outputs of the plan action. A preview has no files and heals nothing. */
export function setDecisionOutputs(
  platform: Platform,
  { released, version, tag, sha, bump, previous }: Decision,
  {
    heal = false,
    files,
    state,
  }: {
    heal?: boolean;
    files?: { notesFile: string; planFile: string } | undefined;
    /** What was changed before, in case this fails. */
    state: string;
  },
): void {
  setOutputs(
    platform,
    {
      released: String(released),
      version,
      tag,
      sha,
      bump,
      previous,
      heal: String(heal),
      "notes-file": files?.notesFile,
      "plan-file": files?.planFile,
    },
    state,
  );
}
