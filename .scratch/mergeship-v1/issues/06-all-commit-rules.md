# 06: All commit rules

**What to build:** Breaking changes, reverts and skip markers give the right version, exactly as the guide's sections 5 and 6 describe.

**Blocked by:** 02, 05

**Status:** ready-for-agent

- [ ] `BREAKING CHANGE:` and `BREAKING-CHANGE:` footers are read, with their note
- [ ] Reverts by type, by GitHub's revert button and by SHA are recognised; a revert of a revert restores the original; pairs are removed before skipped commits
- [ ] The skip marker counts only in the header and is ignored with a warning on a breaking change
- [ ] A revert of a commit outside the range gives a patch
- [ ] Every example table in sections 5 and 6 is covered, and the compatibility suite from 02 passes
