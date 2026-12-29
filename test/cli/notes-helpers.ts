import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mergeshipWith, repo, startMergeship, tempFolder } from "./helpers.ts";

export const TOKEN = "npm-token-of-a-test";

/**
 * A project with a feature to release, and a notes command that runs the given TypeScript. The
 * variables `input`, `output` and `plan` are there for it.
 */
export function projectWithNotes(script: string, file = "notes.ts") {
  const made = repo().commit("fix: a").tag("v1.2.4").commit("feat: b");
  const folder = tempFolder();
  writeFileSync(
    join(folder, file),
    `import { spawn } from "node:child_process";
     import { readFileSync, writeFileSync } from "node:fs";
     const { MERGESHIP_INPUT: input = "", MERGESHIP_OUTPUT: output = "" } = process.env;
     const plan = JSON.parse(readFileSync(input, "utf8"));
     ${script}`,
  );
  const command = `"${process.execPath}" "${join(folder, file)}"`;
  const planFolder = join(made.path, ".mergeship");
  const read = (name: string) => readFileSync(join(planFolder, name), "utf8");
  const args = ["plan", "--branch", "main", "--notes-command", command];
  const env = {
    GITHUB_REPOSITORY: "octo/cat",
    GITHUB_REF: "refs/heads/main",
  };
  return {
    ...made,
    /** A place for what the command wants to tell the test. */
    folder,
    command,
    env,
    run(flags: string[] = [], more: Record<string, string> = {}) {
      return mergeshipWith({ ...env, ...more }, made.path, ...args, ...flags);
    },
    /** Does not wait for it to end. */
    start: () => startMergeship(env, made.path, ...args),
    notes: () => read("notes.md"),
    plan: () => JSON.parse(read("plan.json")),
    config(text: string) {
      writeFileSync(join(made.path, "mergeship.toml"), text);
    },
  };
}

export type Project = ReturnType<typeof projectWithNotes>;

/** Waits for a process to be gone. A killed one can still be listed for a moment. */
export async function isGone(pid: number): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await Bun.sleep(20);
  }
  return false;
}
