# 05: Plan a version from git tags

**What to build:** a maintainer runs `mergeship plan --dry-run` in a real repository and sees the last release, the commits since it, the bump and the next version. The version alone goes to standard output, so `VERSION=$(mergeship plan --dry-run)` works. This ticket also sets up the project, CI and the test helpers that later tickets build on.

**Blocked by:** None (can start immediately).

**Status:** needs-user: push the branch, so that CI runs for the first time

- [x] The last release is the highest stable release tag in the planned SHA's history; tags on other branches, pre-releases and other names are ignored
- [x] `feat`, `fix`, `perf` and `!` give the bumps in the guide; every other header gives none
- [x] With no last release, the first releasable commit gives `1.0.0`
- [x] Nothing releasable exits 0, prints nothing to standard output and says which commits led to that
- [x] Non-conventional commits are reported and ignored
- [x] A shallow clone, a folder that is not a repository, and unknown commands or flags exit 2; errors say what happened, what state was left and what to do
- [x] A next tag that already exists outside this history exits 3
- [x] Planning changes nothing in the repository
- [x] A 5,000-commit repository is planned in under 2 seconds
- [ ] CI runs type check, lint, format, `actionlint`, tests on Linux, macOS and Windows, full coverage of the core, and a check that the core imports nothing outside itself

**Left to later tickets:** `BREAKING CHANGE` footers, reverts and skip markers (06); the config file and `--json` (07); the registry (08); plan files, so `plan` without `--dry-run` is refused for now (09).

## Comments

- The CI box is open: the workflow has not run yet, so `actionlint`, Linux and Windows are unproven. Bun's coverage reports lines and functions but not branches, so the guide's branch threshold for the core is not enforced.
- Replaying the nine releases of mocks-to-msw gave the same version every time.
- For ticket 14: run from source or with `bunx`, Bun executes a `preload` from the target repository's `bunfig.toml`. The spec only rules this out for binaries.
