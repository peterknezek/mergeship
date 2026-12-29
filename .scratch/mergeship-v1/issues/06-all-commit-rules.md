# 06: All commit rules

**What to build:** Breaking changes, reverts and skip markers give the right version, exactly as the guide's sections 5 and 6 describe.

**Blocked by:** 02, 05

**Status:** done

- [x] `BREAKING CHANGE:` and `BREAKING-CHANGE:` footers are read, with their note
- [x] Reverts by type, by GitHub's revert button and by SHA are recognised; a revert of a revert restores the original; pairs are removed before skipped commits
- [x] The skip marker counts only in the header and is ignored with a warning on a breaking change
- [x] A revert of a commit outside the range gives a patch
- [x] Every example table in sections 5 and 6 is covered, and the compatibility suite from 02 passes

## Comments

For the maintainer:

- **A `Reapply "…"` of a revert that was already released** gives no release, because it counts only when its body names a revert in the range. The restored change ships unannounced until the next release.
- **`Revert "feat: a"` does not match `feat: a (#42)`.** Headers must be equal, as section 5 says. Without a SHA, such a revert gives a patch and the reverted commit still counts.
- **A breaking change footer on a `Revert "…"` commit counts.** The guide ignores footers only on non-conventional commits, and a revert is not ignored.
- Breaking footers on non-conventional commits, in lowercase or in squash bullets still follow the guide. That decision is open, see ticket 02.
