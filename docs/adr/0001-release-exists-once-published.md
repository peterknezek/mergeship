# A release exists once it is published

Because mergeship publishes before it tags, a version can be on the registry with no tag in the repository. We decided that a release exists from the moment its version is published, and that the tag and GitHub release only record it. A published version can never be reused, so treating it as "not released yet" makes the next plan compute a version that is already taken.

## Considered Options

- **A release exists once it is tagged.** This keeps the tag as the only source of truth and needs no registry read to find the last release. Rejected because after a failed finalize, the next plan counts from the older tag and plans the published version again.
- **A release exists once it is published.** Chosen.

## Consequences

- The last release is the highest published version built from a commit in the planned SHA's history, tagged or not. Planning must therefore read the registry to find it. This replaces the implementation guide's original rule that only tags are consulted. The bump still comes from the commits alone.
- A plan is out of date once a higher release exists on the same line of history. Publishing it must be refused, or re-running an old pipeline could move npm's `latest` back to a lower version.
- Planning now depends on the registry reporting which commit a version was built from. Whether `gitHead` is reliable for this is still an open question in section 20 of the guide, and must be answered before planning is built, not only before finalize.
- Projects that do not publish to a registry have no published version to consult, so for them a release exists once its tag does.
