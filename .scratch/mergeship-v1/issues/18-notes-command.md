# 18: Notes command

**What to build:** A maintainer can replace the notes with any command, and a broken command never blocks a release.

**Blocked by:** 09; the spec wants 17 before it ships

**Status:** ready-for-agent

- [ ] The contract, validation and sanitizing in section 8 are covered with real child processes, including killed process trees
- [ ] The command gets a copy of the plan and cannot change the real one
- [ ] Every failure falls back to default notes with a warning
- [ ] The command does not run for previews or healed releases
