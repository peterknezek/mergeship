# 01: Check what npm records

**What to build:** A maintainer can trust that the registry says which commit a version was built from. Answer from primary sources and real registry data, and write the result to `docs/research/npm-publish-metadata.md`.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] States for Bun, npm and pnpm whether `gitHead` set in `package.json` reaches the registry, with real published versions or tool source as evidence
- [x] States where the provenance attestation holds the source commit and how to read it without a login, as the fallback
- [x] States which of the three support npm trusted publishing and provenance, and from which version
- [x] Recommends one rule for reading the source commit, and lists what only a real publish can prove
- [x] Publishes nothing and uses no account

## Comments

- Still open for the sandbox (15): that the registry keeps a stamped `gitHead` sent by `bun publish`. Bun sends it, but no published example was found.
- For 12: `pnpm publish` refuses a stamped working copy without `--no-git-checks`. The Bun fallback must publish the tarball from `bun pm pack`.
- For 12: provenance is not supported for private repositories, so `publish.provenance = true` cannot simply become `--provenance`.
