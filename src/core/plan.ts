import { isPackageName } from "./package.ts";
import { fullSha } from "./registry.ts";
import {
  type Change,
  type Plan,
  type PlanCommit,
  SCHEMA_VERSION,
} from "./schema.ts";
import { parseStable } from "./semver.ts";
import { printable } from "./text.ts";

const MAX_FILES = 200;
const REPOSITORY = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/;

/** Whether the text has the form `owner/repo`, so that it is safe in an address. */
export function isRepository(text: string): boolean {
  return REPOSITORY.test(text);
}

/** A commit as `plan.json` shows it. */
export function planCommit(change: Change, files: string[]): PlanCommit {
  const { header, message, authorName, login, breakingNote, pull } = change;
  const { sha, type, scope, subject, breaking, conventional } = change;
  return {
    sha,
    ...(type !== undefined && { type }),
    ...(scope !== undefined && { scope }),
    subject,
    body: message.slice(header.length).trim(),
    breaking,
    ...(breakingNote !== undefined && { breaking_note: breakingNote }),
    conventional,
    author: { name: authorName, ...(login !== undefined && { login }) },
    ...(pull && { pr: pull }),
    files: files.slice(0, MAX_FILES),
  };
}

export interface Comparison {
  /** Such as `https://github.com`. */
  serverUrl: string;
  repository: string;
  /** Tags or SHAs. */
  from: string;
  to: string;
}

export function compareUrl(comparison: Comparison): string {
  const { serverUrl, repository, from, to } = comparison;
  const escaped = (ref: string) =>
    encodeURIComponent(ref).replaceAll("%2F", "/").replaceAll("%40", "@");
  return `${serverUrl}/${repository}/compare/${escaped(from)}...${escaped(to)}`;
}

/** The `owner/repo` in the address of a git remote, if it is on this GitHub server. */
export function repositoryOf(
  remote: string,
  serverUrl: string,
): string | undefined {
  const [, host = "", path = ""] =
    /^(?:(?:https?|ssh):\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+(?=\/))?[:/](.+)$/.exec(
      remote,
    ) ?? [];
  const server = serverUrl.replace(/^https?:\/\//, "").replace(/[:/].*$/, "");
  if (host.toLowerCase() !== server.toLowerCase()) return undefined;
  const repository = path.replace(/\/$/, "").replace(/\.git$/, "");
  return isRepository(repository) ? repository : undefined;
}

/** Checks the parsed content of a `plan.json`. It may have fields that this version ignores. */
export function readPlan(
  content: unknown,
): { plan: Plan } | { problem: string } {
  const plan = Object(content);
  if (plan.schema_version === undefined)
    return { problem: "has no `schema_version`" };
  if (plan.schema_version !== SCHEMA_VERSION) {
    const found = printable(JSON.stringify(plan.schema_version));
    return {
      problem: `has the \`schema_version\` ${found}, but this version of mergeship reads only ${SCHEMA_VERSION}`,
    };
  }
  const wrong = Object.keys(FIELDS).find((key) => !FIELDS[key]?.(plan));
  return wrong === undefined
    ? { plan: plan as Plan }
    : { problem: `has a missing or wrong \`${wrong}\`` };
}

type Fields = Record<string, unknown>;

/** The fields that the later steps act on. The commits are only for the notes command. */
const FIELDS: Record<string, (plan: Fields) => boolean> = {
  released: ({ released }) => typeof released === "boolean",
  bump: ({ bump }) =>
    ["major", "minor", "patch", "none"].includes(bump as string),
  sha: ({ sha }) => isSha(sha),
  version: ({ released, version }) => !released || isVersion(version),
  tag: ({ released, version, tag }) => !released || isTag(tag, version),
  previous: ({ previous }) => previous === undefined || isVersion(previous),
  branch: ({ branch }) => isLine(branch),
  repository: ({ repository }) =>
    typeof repository === "string" && isRepository(repository),
  package: ({ package: name }) =>
    name === null || (typeof name === "string" && isPackageName(name)),
  default_notes: ({ default_notes: notes }) => typeof notes === "string",
  commits: ({ commits }) => Array.isArray(commits),
  heal: ({ heal }) =>
    Array.isArray(heal) &&
    heal
      .map(Object)
      .every(
        ({ version, tag, sha, notes }) =>
          isVersion(version) &&
          isTag(tag, version) &&
          isSha(sha) &&
          typeof notes === "string",
      ),
};

function isLine(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !/\p{Cc}/u.test(value);
}

function isVersion(value: unknown): boolean {
  return typeof value === "string" && parseStable(value) !== undefined;
}

function isTag(value: unknown, version: unknown): boolean {
  return isLine(value) && value.endsWith(String(version));
}

function isSha(value: unknown): boolean {
  return fullSha(value) !== undefined;
}
