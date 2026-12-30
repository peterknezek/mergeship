import { $ } from "bun";
import type { RawCommit } from "../core/schema.ts";
import type { Tag } from "../core/version.ts";

export type Checkout =
  | { state: "ready"; headSha: string }
  | { state: "shallow" }
  | { state: "empty" }
  | { state: "unreadable"; reason: string };

/** The author's name is untrusted, like the message. */
export type AuthoredCommit = RawCommit & { authorName: string };

export type Git = ReturnType<typeof openGit>;

export function openGit(cwd: string) {
  const run = (args: string[], stdin = "") =>
    $`git ${args} < ${Buffer.from(stdin)}`.cwd(cwd).quiet().nothrow();

  async function read(args: string[], stdin?: string): Promise<string> {
    const { stdout, stderr, exitCode } = await run(args, stdin);
    if (exitCode !== 0)
      throw new Error(
        `git failed with exit code ${exitCode}: ${stderr}`.trim(),
      );
    return stdout.toString();
  }

  async function tags(filter: string): Promise<Tag[]> {
    // For an annotated tag, *objectname is the commit behind the tag object.
    const format = "%(refname:strip=2)%00%(objectname)%00%(*objectname)";
    const lines = await read([
      "for-each-ref",
      filter,
      `--format=${format}`,
      "refs/tags",
    ]);
    return lines
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [name = "", object = "", commit] = line.split("\0");
        return { name, sha: commit || object };
      });
  }

  return {
    /** The top folder of the working copy that contains `cwd`, if there is one. */
    async root(): Promise<string | undefined> {
      const { stdout, exitCode } = await run(["rev-parse", "--show-toplevel"]);
      const path = stdout.toString().replace(/\r?\n$/, "");
      return exitCode === 0 && path !== "" ? path : undefined;
    },

    async checkout(): Promise<Checkout> {
      const shallow = await run(["rev-parse", "--is-shallow-repository"]);
      if (shallow.exitCode !== 0) {
        return {
          state: "unreadable",
          reason: shallow.stderr.toString().trim(),
        };
      }
      if (shallow.stdout.toString().trim() === "true")
        return { state: "shallow" };
      const head = await run([
        "rev-parse",
        "--verify",
        "--quiet",
        "HEAD^{commit}",
      ]);
      if (head.exitCode !== 0) return { state: "empty" };
      return { state: "ready", headSha: head.stdout.toString().trim() };
    },

    /** The commit that is checked out, also in a shallow clone. Undefined if there is none. */
    async head(): Promise<string | undefined> {
      const args = ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"];
      const { stdout, exitCode } = await run(args);
      return exitCode === 0 ? stdout.toString().trim() : undefined;
    },

    /** The commit and all its ancestors. */
    async history(sha: string): Promise<Set<string>> {
      return new Set((await read(["rev-list", sha, "--"])).split("\n"));
    },

    /** False also if one of the commits is not in this clone. */
    async isAncestor(ancestor: string, descendant: string): Promise<boolean> {
      const args = ["merge-base", "--is-ancestor", ancestor, descendant];
      return (await run(args)).exitCode === 0;
    },

    /** The branch that is checked out, or undefined for a detached commit. */
    async currentBranch(): Promise<string | undefined> {
      const { stdout } = await run(["symbolic-ref", "--short", "-q", "HEAD"]);
      return stdout.toString().trim() || undefined;
    },

    /** The default branch of `origin`, if git knows it. A clone does, but not a CI checkout. */
    async originBranch(): Promise<string | undefined> {
      const head = "refs/remotes/origin/HEAD";
      const { stdout } = await run(["symbolic-ref", "-q", head]);
      const ref = stdout.toString().trim();
      return ref.replace("refs/remotes/origin/", "") || undefined;
    },

    /** The address of `origin`. It can hold a password. */
    async originUrl(): Promise<string | undefined> {
      const { stdout, exitCode } = await run(["remote", "get-url", "origin"]);
      return exitCode === 0 ? stdout.toString().trim() : undefined;
    },

    /** The commit that a ref or an expression names, or undefined if there is none. */
    async commitOf(name: string): Promise<string | undefined> {
      const { stdout, exitCode } = await run([
        "rev-parse",
        "--verify",
        "--quiet",
        `${name}^{commit}`,
      ]);
      return exitCode === 0 ? stdout.toString().trim() : undefined;
    },

    async parents(sha: string): Promise<string[]> {
      const line = await read(["rev-list", "--parents", "-n", "1", sha, "--"]);
      return line.trim().split(" ").slice(1);
    },

    async tagExists(name: string): Promise<boolean> {
      const { exitCode } = await run([
        "show-ref",
        "--verify",
        "--quiet",
        `refs/tags/${name}`,
      ]);
      return exitCode === 0;
    },

    /** Tags whose commit is `sha` or one of its ancestors. */
    tagsMergedInto: (sha: string) => tags(`--merged=${sha}`),

    /** Tags whose commit is `sha` or has it as an ancestor. */
    tagsContaining: (sha: string) => tags(`--contains=${sha}`),

    /**
     * Commits reachable from `to` but not from `from`, oldest first. A rebase leaves out merge
     * commits.
     */
    async commits(
      { from, to }: { from: string | undefined; to: string },
      method: "merge" | "rebase" = "merge",
    ): Promise<AuthoredCommit[]> {
      const log = await read([
        // A user's log.showSignature setting would add lines to the output.
        "-c",
        "log.showSignature=false",
        "log",
        "-z",
        "--topo-order",
        "--reverse",
        ...(method === "rebase" ? ["--no-merges"] : []),
        "--encoding=UTF-8",
        "--format=%H%n%an%n%B",
        from ? `${from}..${to}` : to,
        "--",
      ]);
      return log
        .split("\0")
        .filter(Boolean)
        .map((entry) => {
          const [sha = "", authorName = ""] = entry.split("\n", 2);
          const message = entry.slice(sha.length + authorName.length + 2);
          return { sha, authorName, message };
        });
    },

    /** The paths that each commit changed, by SHA. Merge commits have none. */
    async changedFiles(shas: string[]): Promise<Map<string, string[]>> {
      // Git skips a last line that does not end.
      const input = shas.map((sha) => `${sha}\n`).join("");
      const args = "diff-tree --stdin --root -r --raw -z --no-renames";
      const output = await read(args.split(" "), input);
      const files = new Map<string, string[]>();
      let current: string[] = [];
      // Each path follows an entry that starts with a colon. Anything else is the next SHA.
      const parts = output.split("\0").values();
      for (const part of parts) {
        if (part.startsWith(":")) current.push(parts.next().value ?? "");
        else {
          current = [];
          files.set(part, current);
        }
      }
      return files;
    },
  };
}
