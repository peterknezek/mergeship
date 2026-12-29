export interface RawCommit {
  sha: string;
  /** Full message: header and body. */
  message: string;
}

export interface ParsedCommit {
  sha: string;
  header: string;
  conventional: boolean;
  type?: string;
  scope?: string;
  /** Header without type and scope, or the whole header if not conventional. */
  subject: string;
  breaking: boolean;
  /** What the breaking change footers say. */
  breakingNote?: string;
  /** Which commit this one reverts. Headers are compared without skip markers. */
  revert?: { sha?: string; header: string };
  /** The revert that git's `Reapply "…"` undoes. It counts only if that revert is in the range. */
  reapplies?: string;
  /** Marked to be left out of the bump and the notes, and not breaking. */
  skip: boolean;
  /** The pull request, from the number at the end of the header. */
  pr?: number;
}
