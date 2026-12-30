# 03: Try `act` with stub actions

**What to build:** A developer can debug the actions locally through one safe script. Optional aid; blocks nothing.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] The script always passes an empty GitHub token and uses a throwaway repository
- [x] The unconfirmed points in `docs/research/running-github-actions-locally.md` are answered

## Comments

`bun scripts/act.ts [release|nothing|failed|heal|preview]` runs the real actions, not stubs, with a binary built from the working copy, and compares the results of the jobs and every write with what is expected. The research document lists what the runs showed and the four points that were not tried, with the reasons.
