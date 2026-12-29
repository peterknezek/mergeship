import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Plan } from "../../src/core/schema.ts";
import type { LocalServer, Repository, State } from "../server/server.ts";
import { mergeshipAt, tempFolder } from "./helpers.ts";

export const REPOSITORY = "octo/cat";
export const NAME = "@octo/cat";
export const SHA = "a".repeat(40);
export const OTHER = "b".repeat(40);
export const NOTES = "## Features\n\n- a\n";
export const TOKEN = "github-token-of-a-test";

export const PLAN: Plan = {
  schema_version: 1,
  released: true,
  version: "1.3.0",
  previous: "1.2.4",
  bump: "minor",
  tag: "v1.3.0",
  sha: SHA,
  branch: "main",
  repository: REPOSITORY,
  package: NAME,
  created_at: "2026-12-29T14:00:00Z",
  heal: [],
  commits: [],
  default_notes: "The notes are in notes.md.",
};

/** A folder with nothing but a plan: no checkout, no config file and no package.json. */
export function planned(plan: object = {}, notes = NOTES): string {
  const folder = tempFolder();
  writeFileSync(
    join(folder, "plan.json"),
    JSON.stringify({ ...PLAN, ...plan }),
  );
  writeFileSync(join(folder, "notes.md"), notes);
  return folder;
}

/** 1.3.0 is published from the planned SHA, which is the head of the release branch. */
export function published(repository: Partial<Repository> = {}): State {
  return {
    npm: { [NAME]: { "1.3.0": { gitHead: SHA } } },
    github: {
      [REPOSITORY]: {
        default_branch: "main",
        commits: [{ sha: SHA }],
        ...repository,
      },
    },
  };
}

export function release(tag: string, body: string) {
  const html_url = `https://github.com/${REPOSITORY}/releases/tag/${tag}`;
  return { id: 7, tag_name: tag, name: tag, body, draft: false, html_url };
}

export const finalizeAt = (
  server: LocalServer,
  folder: string,
  flags: string[] = [],
  env: Record<string, string | undefined> = {},
) =>
  mergeshipAt(server, folder, ["finalize", "--plan-dir", ".", ...flags], {
    GITHUB_TOKEN: TOKEN,
    ...env,
  });

export const API = `/repos/${REPOSITORY}`;
export const CREATE_TAG = {
  method: "POST",
  path: `${API}/git/refs`,
  token: TOKEN,
  body: { ref: "refs/tags/v1.3.0", sha: SHA },
};
export const CREATE_RELEASE = {
  method: "POST",
  path: `${API}/releases`,
  token: TOKEN,
  body: {
    tag_name: "v1.3.0",
    name: "v1.3.0",
    body: NOTES,
    draft: false,
    make_latest: "true",
  },
};
