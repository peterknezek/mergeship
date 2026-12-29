# 09: Plan files and default notes

**What to build:** `mergeship plan` writes the plan and useful grouped notes, and gives CI its outputs.

**Blocked by:** 06, 08

**Status:** done

- [x] `plan.json` matches the schema in section 7, with an empty `heal` list until 11
- [x] Default notes match section 8, with snapshot tests
- [x] Pull request data is added when available; when GitHub is down or rate limited, plan warns and continues
- [x] All outputs and the job summary are written in GitHub Actions
- [x] No secret or environment value is in the plan
- [x] Plan without `--dry-run` works, and refuses other branches than the release branch

## Comments

For the tickets that build on this one:

- `src/commands/plan-dir.ts` writes and reads the plan folder (`openPlanDir(planDir)` with `write`, `readPlan`, `readNotes`). The schema is in `src/core/schema.ts`, and `readPlan` in `src/core/plan.ts` checks it. No command reads a plan yet, so the messages for a missing or unreadable plan have no CLI test: 10 and 12 must add them. An unknown `schema_version` exits 2.
- Default notes for any range (11): `readChanges(git, { from, to })`, then `addPullRequests`, then `defaultNotes(changes.range.counted, …)`. In `plan.ts`, fill the empty `heal` list; the output follows it.
- Notes command (18): in `plan.ts`, replace the second argument of `files.write` and the notes of the summary. `default_notes` stays. `src/core/markdown.ts` is for untrusted text in Markdown, not for sanitizing whole notes.
- `setOutputs` and `addSummary` in `src/commands/actions.ts` are for every command. Every output is written between two random delimiters.
- The local server now answers commit lists, pull requests of a commit, and `compare` between two known SHAs. For 10 it still needs `status` and branch names there.

For the maintainer:

- **The branch check also runs when there is nothing to release**, because the plan must name the release branch. Without `branch` in the config, a run with only `docs` commits therefore fails with exit 4 if GitHub is down.
- **Plan needs to know the repository** (`GITHUB_REPOSITORY`, or an `origin` on GitHub), because the schema requires it. Otherwise it exits 2. `--dry-run` works without.
- `--dry-run` writes no plan files, but still sets the outputs (`notes-file` and `plan-file` are empty) and the job summary, as the preview needs them.
- Default notes escape HTML and anything that starts a heading, a quote or a link definition. Links, code and mentions work as the author wrote them. Notes over 100,000 bytes leave out entries and say how many, because GitHub would refuse them after the tag is created. The guide says none of this.
- Commits without a scope come first in a group. `compare_url` uses the full SHA.
- Pull request data needs `GITHUB_TOKEN`. It is read for the newest 300 commits and logins for up to 1,000, because a job may send about 1,000 requests an hour.
- The plan holds commit and pull request text unchanged. If someone committed a secret, it is in the plan too.
- `--plan-dir` is relative to the current folder, like `--config`. The default is `.mergeship` in the repository root.
