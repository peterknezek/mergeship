# 13: Compiled binaries

**What to build:** The same tool runs as one file on Linux, macOS and Windows without Bun installed.

**Blocked by:** 05

**Status:** needs-user: push the branch, so that CI runs for the first time

- [x] One script builds the default and the fallback binary for a target, with names and checksums as in section 16
- [x] The CLI suite runs unchanged against a given binary
- [x] A project's `.env` and `bunfig.toml` are ignored by both builds, and a test proves it
- [ ] CI builds and tests each target on a runner of its own platform where one exists


## Comments

- The CI box is open: the workflow has not run and `actionlint` was not available locally, so `linux-x64`, `darwin-x64` and `windows-x64` are unproven for both builds.
- On `darwin-arm64` both binaries pass the whole CLI suite, including the `.env` and `bunfig.toml` tests. Those tests fail against a binary built without the two `--no-compile-autoload` flags. From source they are skipped, because Bun reads both files itself.
- On `linux-arm64` (the `oven/bun:1.5.0` image) both binaries build, their checksums match, and the usage tests that need no git pass. The image has no git, so the plan tests and the `.env` test have not run there.
- For ticket 16: `bun run build` writes `dist/default` and `dist/fallback` with the same file names, so a release ships one folder or the other. Stamp the version before building, because the name and `--version` come from `package.json`. Each runner writes a `checksums.txt` for its own target, so the release has to join them.
- Intel macOS runners end in fall 2027 (guide, section 20).
