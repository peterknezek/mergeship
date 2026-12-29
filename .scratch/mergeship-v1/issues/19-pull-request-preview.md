# 19: Pull request preview

**What to build:** A pull request shows the version it would release.

**Blocked by:** 14; the spec wants 17 before it ships

**Status:** done

- [x] `--merge-method` and `--pr-title` work as in sections 12 and 13
- [x] The job summary is always written; one comment is updated in place when the token allows it
- [x] A read-only token is not an error
- [x] No secrets and no notes command are used

## Comments

Ticket 14 must wire:

- **Plan action.** Pass `merge-method` and `pr-title` only when they are not empty, and give the input `merge-method` an empty default. The CLI uses `squash` by itself. It refuses both flags without `--dry-run`, so a default of `squash` that is always passed, as the table in section 12 suggests, would break real releases.
- Pass the title through `env:` and as one argument: `--pr-title="$PR_TITLE"`. As two arguments, a title that starts with `-` would be a usage error.
- Pass `github-token` as `GITHUB_TOKEN`. The CLI writes the job summary, the outputs and the comment itself.
- With `dry-run`, upload no artifact.
- **Example workflow.** As in section 12, plus a concurrency group per pull request with `cancel-in-progress: true`. Two previews that run at the same time could each create a comment, or the older one could finish last. `fetch-depth: 0` is required.

For the maintainer:

- **Base branch.** The newest `origin/<base>` in the clone, then the first parent of GitHub's merge commit. So a release made after that merge commit counts. Commits on the base branch that are not released yet count too.
- A pull request into another branch than the release branch shows that it creates no release. If GitHub does not name the default branch, the base branch is taken for the release branch, with a warning.
- **Whose comment.** The author must be the owner of the token, which GraphQL's `viewer` tells. If it does not, nothing is written. Another workflow that uses the same `GITHUB_TOKEN` is the same author, so its comment is taken for the preview if it starts with the marker. That `viewer` gives `github-actions[bot]` for `GITHUB_TOKEN` is taken from the source of `marocchino/sticky-pull-request-comment`, not from GitHub's documentation. **The sandbox (ticket 15) must confirm it.**
- A 403 or 404 for the comment is only an info line. Every other failure is a warning. Neither changes the exit code.
- The comment has no `by @login` and no link to the changes: it must not mention anybody, and the new tag does not exist yet.
- `NPM_TOKEN` is ignored, so a registry that answers only with a token cannot be previewed (exit code 3). An npm outage still fails a preview (exit code 4), because the last release may be known only there.
- **Where a preview can be wrong.** As section 12 says, only the title counts for `squash`. GitHub can also use the message of a single commit as the header, or put commit messages with a `BREAKING CHANGE:` footer into the body, which would then count. For `merge`, the merge commit itself is not counted, but a repository can be set to give it the title of the pull request. For `rebase`, a commit that is already on the base branch as a copy still counts.
