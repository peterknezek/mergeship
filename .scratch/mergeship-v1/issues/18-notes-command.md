# 18: Notes command

**What to build:** A maintainer can replace the notes with any command, and a broken command never blocks a release.

**Blocked by:** 09; the spec wants 17 before it ships

**Status:** ready-for-agent

- [x] The contract, validation and sanitizing in section 8 are covered with real child processes, including killed process trees
- [x] The command gets a copy of the plan and cannot change the real one
- [x] Every failure falls back to default notes with a warning
- [ ] The command does not run for previews or healed releases

## Comments

- The last box is open only for healed releases: plan has no healing before 11. The command runs once, for the planned release, in `plan.ts`. Ticket 11 must keep `default_notes` in the `heal` entries and test that the command does not run for them. Dry runs, no release and refused plans are tested.

For the maintainer:

- **Environment.** Section 8 says it is inherited, and also that an agent gets no registry token and no GitHub token that can write. Section 15 allows a registry token in plan only for preflight. So `NPM_TOKEN` and `NODE_AUTH_TOKEN` are not passed on, and everything else is, including `GITHUB_TOKEN`, because mergeship cannot see whether it can write. The plan job must therefore keep `contents: read`. If its job had `id-token: write`, the command could get a publish identity.
- `GITHUB_OUTPUT`, `GITHUB_ENV`, `GITHUB_PATH`, `GITHUB_STATE` and `GITHUB_STEP_SUMMARY` are not passed on either, because with them a command could change the outputs of plan or make the step fail. The guide does not say so. This is not a sandbox: a command that searches for these files can still find them.
- **Mentions that are not wrapped.** Backticks work only where Markdown makes code of them. Next to other backticks, in HTML blocks and after unclear code, an invisible space follows the `@` instead. In an address `@` becomes `%40`. Clear code stays as it is, so `npm i @scope/name` can be copied. An encoded `&#64;` counts as `@`.
- A comment or script without an end is removed with everything after it, as a browser would hide it. Inside clear code both stay, because they are shown as text there. More than 200 removals give the default notes.
- `notes.max_bytes` is checked before and after sanitizing, because the backticks count too.
- On a timeout, the whole tree is killed at once with SIGKILL. When the command ends by itself, what it left in its process group is killed too. A process that starts its own session and whose parent has ended cannot be found. If mergeship is stopped by a signal, it stops the command first.
- The output is in the log with the label `notes command | `, without empty lines and colors, and hidden by `--quiet`. After 10 MB per stream the rest is left out. The command gets no standard input.
- Tested on macOS and on Linux (in a container without `ps`). **The Windows path (`cmd /c`, `taskkill /T`) is written but untested.**
