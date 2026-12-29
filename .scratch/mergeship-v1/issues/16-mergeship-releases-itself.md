# 16: mergeship releases itself

**What to build:** mergeship is released by the workflow it recommends.

**Blocked by:** 14; going live needs 15

**Status:** ready-for-agent

- [ ] The release workflow plans, builds and tests every binary, publishes, finalizes and uploads assets with attestations
- [ ] It bootstraps from source, and can only be started by hand until the maintainer enables it
- [ ] The moving major tag is updated by its own small workflow
- [ ] The npm package holds one bundled file, the license and the README
- [ ] Live: two real releases with no manual step (needs the maintainer)
