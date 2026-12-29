# 13: Compiled binaries

**What to build:** The same tool runs as one file on Linux, macOS and Windows without Bun installed.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] One script builds the default and the fallback binary for a target, with names and checksums as in section 16
- [ ] The CLI suite runs unchanged against a given binary
- [ ] A project's `.env` and `bunfig.toml` are ignored by both builds, and a test proves it
- [ ] CI builds and tests each target on a runner of its own platform where one exists
