# mergeship

mergeship turns the commits merged to a branch into a published package version, and records that version in the repository only after it has been published.

## Language

### Commits

**Release branch**:
The branch whose merges produce releases.
_Avoid_: Main branch, default branch

**Bump**:
The size of a version change: major, minor, patch or none.
_Avoid_: Increment, release type

**Releasable commit**:
A commit that contributes a bump other than none. Skipped commits and both halves of a revert pair are never releasable.

**Skipped commit**:
A commit whose header marks it to be left out of the bump and the notes. Its changes still ship with the next release, so a breaking change can never be a skipped commit, even when marked.
_Avoid_: Skipped release

**Revert pair**:
A commit and the commit that reverts it, both made since the last release, which cancel each other out even if either is marked to be skipped.

### Planning

**Plan**:
The decision about whether to release and what the release contains, made for one planned SHA without changing anything outside the plan.

**Planned SHA**:
The exact commit a plan was made for, and the only commit that may be built, published and tagged under it.
_Avoid_: Current head, release commit

**Preflight**:
The checks made while planning that the later steps are able to succeed.

**Default notes**:
The release notes mergeship writes itself, used whenever a notes command is absent or fails.

**Notes command**:
A command supplied by the user that writes the release notes in place of the default notes. It decides nothing but the text of the notes: it cannot change the plan or attach files to the GitHub release.
_Avoid_: Notes plugin, notes template

### Releasing

**Release**:
A version of the package built from one planned SHA, existing from the moment it is published, whether or not it has been finalized. For a project that does not publish to a registry, it exists once its release tag does.
_Avoid_: "Release" for a plan, a release tag or a GitHub release

**Last release**:
The highest release built from a commit in the planned SHA's history, whether or not it has been finalized.
_Avoid_: Last release tag, latest release, previous version

**Stamp**:
To write the planned version and planned SHA into the working copy of the package, without committing them.

**Publish**:
To put the built package on the registry under the planned version. The word is reserved for the registry.
_Avoid_: Deploy; "publish" for making a GitHub release visible

**Finalize**:
To record a release in the repository by creating its release tag and GitHub release.

**Unfinalized release**:
A release missing its release tag, its GitHub release or both, and higher than the highest finalized release. Versions published before a project's first finalized release do not count.
_Avoid_: Missing tag, orphaned version

**Healing**:
Finalizing every unfinalized release, oldest first, whether or not there is anything new to release.
_Avoid_: Repair, recovery, backfill

**Release tag**:
A git tag made of the tag prefix and a full version, pointing at that release's planned SHA. A moving major tag such as `v1` is not a release tag.
_Avoid_: Version tag

**GitHub release**:
The page on GitHub that presents a release tag and its notes. Always written in full, never shortened to "release".

**Draft marker**:
An optional unpublished GitHub release showing that a planned release is in flight. It becomes the GitHub release when finalized, and is never a stage for reviewing or approving notes.
_Avoid_: Draft release, review draft
