# 02: Record semantic-release's behaviour

**What to build:** A maintainer who migrates gets the same versions apart from documented differences. Run semantic-release in dry-run mode on throwaway local repositories and commit the results as data.

**Blocked by:** None (can start immediately)

**Status:** done

- [x] A fixture file holds commit ranges with the version semantic-release gives for each
- [x] Ranges that hit a deliberate difference are in a separate list with both expected versions
- [x] Confirms or corrects each "to be confirmed" row and each semantic-release question in the guide's section 20
- [x] The generator is committed with its exact semantic-release version, and semantic-release is not a dependency of mergeship
- [x] Nothing is sent to a real remote or registry

## Comments

The data is in `test/fixtures/semantic-release/`. For the maintainer to decide; nothing below was changed in mergeship's rules:

- **Breaking changes that get lost.** semantic-release gives a major version for a `BREAKING CHANGE:` footer on a non-conventional or merge commit, in lowercase, or as a `* ` bullet in a squash body. By the guide's rules mergeship gives a patch or no release, so a breaking change could ship unannounced.
- **`Reapply "…"`.** Newer git versions write this header for a revert of a revert. By the guide's rules it is not a revert, so the restored commit is not released. semantic-release has the same gap, so the range is under `same`.
- semantic-release 25.0.9 gives the same results, apart from two ranges it calls breaking: "breaking change without a colon" and "indented breaking change".
