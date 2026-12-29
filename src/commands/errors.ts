export const ExitCode = {
  internal: 1,
  usage: 2,
  preflight: 3,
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
