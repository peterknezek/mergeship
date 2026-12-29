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
}
