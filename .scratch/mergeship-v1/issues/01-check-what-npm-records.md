# 01: Check what npm records

**What to build:** A maintainer can trust that the registry says which commit a version was built from. Answer from primary sources and real registry data, and write the result to `docs/research/npm-publish-metadata.md`.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] States for Bun, npm and pnpm whether `gitHead` set in `package.json` reaches the registry, with real published versions or tool source as evidence
- [ ] States where the provenance attestation holds the source commit and how to read it without a login, as the fallback
- [ ] States which of the three support npm trusted publishing and provenance, and from which version
- [ ] Recommends one rule for reading the source commit, and lists what only a real publish can prove
- [ ] Publishes nothing and uses no account
