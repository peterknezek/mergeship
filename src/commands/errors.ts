import type { RequestFailed } from "../adapters/http.ts";
import { printable } from "../core/text.ts";

export const ExitCode = {
  internal: 1,
  usage: 2,
  preflight: 3,
  remote: 4,
  invariant: 5,
} as const;

interface Problem {
  exitCode: (typeof ExitCode)[keyof typeof ExitCode];
  /** What happened, with the concrete value. */
  what: string;
  /** What state was left behind. */
  state?: string;
  /** What to do next. */
  next: string;
}

/** An expected failure. Always says what happened, what state was left and what to do next. */
export class MergeshipError extends Error {
  readonly exitCode: number;

  constructor({
    exitCode,
    what,
    state = "Nothing was changed.",
    next,
  }: Problem) {
    super([what, state, next].join("\n"));
    this.exitCode = exitCode;
  }
}

/** For a read. After a failed write, the state must be described. */
export function remoteFailure(error: RequestFailed): MergeshipError {
  return new MergeshipError({
    exitCode: ExitCode.remote,
    what: `A request failed. ${printable(error.message)}`,
    next: "Run again later. If it keeps failing, check the address and the network.",
  });
}
