import type { Bump } from "./bump.ts";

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
  /** Which commit this one reverts: its SHA, its pull request and its header, as far as given. */
  revert?: { sha?: string; pr?: number; header: string };
  /** Marked to be left out of the bump and the notes, and not breaking. */
  skip: boolean;
  /** The pull request, from the number at the end of the header. */
  pr?: number;
}

/** A commit with its author and, once it is looked up, what GitHub knows about it. */
export interface Change extends ParsedCommit, RawCommit {
  authorName: string;
  /** The author's name on GitHub. */
  login?: string;
  /** The pull request that brought the commit. */
  pull?: PullRequest;
}

export interface PullRequest {
  number: number;
  title: string;
  body: string;
  labels: string[];
  url: string;
}

export const SCHEMA_VERSION = 1;

/**
 * The content of `plan.json`, a public contract. Adding a field is a minor change. Removing or
 * renaming one needs a new SCHEMA_VERSION and a major release.
 */
export interface Plan {
  schema_version: typeof SCHEMA_VERSION;
  /** The plan contains a release. It is not published yet. */
  released: boolean;
  /** Set when there is no release. */
  reason?: string;
  version?: string;
  /** Missing before the first release. */
  previous?: string;
  bump: Bump;
  tag?: string;
  /** The planned SHA. */
  sha: string;
  /** The release branch. */
  branch: string;
  /** Such as `owner/repo`. */
  repository: string;
  /** The name on the registry, or null if publishing is disabled. Finalize has no checkout. */
  package: string | null;
  compare_url?: string;
  /** ISO 8601. */
  created_at: string;
  /** Unfinalized releases, oldest first. */
  heal: HealEntry[];
  /** Without skipped commits and revert pairs, oldest first. */
  commits: PlanCommit[];
  /** Markdown. Empty when there is no release. */
  default_notes: string;
}

export interface HealEntry {
  version: string;
  tag: string;
  /** The commit the release was built from. */
  sha: string;
  /** Default notes for the release's own commits. */
  notes: string;
}

export interface PlanCommit {
  sha: string;
  type?: string;
  scope?: string;
  subject: string;
  body: string;
  breaking: boolean;
  breaking_note?: string;
  conventional: boolean;
  author: { name: string; login?: string };
  pr?: PullRequest;
  /** The paths it changed, at most 200. Empty for a merge commit. */
  files: string[];
}
