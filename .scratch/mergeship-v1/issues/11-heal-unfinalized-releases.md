# 11: Heal unfinalized releases

**What to build:** The next run completes every release that was published but not finalized, oldest first, even with nothing new to release.

**Blocked by:** 10

**Status:** done

- [x] Plan lists them in `heal` with default notes for their own range, following section 10
- [x] With no finalized release, nothing is healed
- [x] If GitHub releases cannot be read, plan warns and leaves healing to a later run
- [x] Finalize heals before the new release, and when there is no new release
- [x] Failure table rows 7 to 10 pass

## Comments

- The rule is `findUnfinalized` in `src/core/heal.ts`. `src/commands/healing.ts` asks GitHub and renders the notes.
- To find the highest finalized release, plan looks up the GitHub release of each release tag, highest first. Normally that is one request. It never relies on seeing drafts. It stops after 100 tags, and after the first one if the project has no GitHub release at all.
- An error of finalize starts its second line with "Already healed: v1.2.5." if something was healed before it (`afterHealing` in `src/commands/finalize.ts`).
- With `--json`, finalize lists healed releases in `healed`. The outputs `tag` and `release-url` are only for the new release.

For the maintainer:

- **Without `GITHUB_TOKEN`, plan does not look for releases to heal.** It says so, as a warning only if the last release has no tag, or if a new release would end healing for a published version without one.
- `--make-latest=true` does not count for healed releases, or it could make an older one the latest. They use `auto`. `false` counts for them too.
- A version from another history, or one whose tag is on another commit than the one it was built from, is left out with a warning in every run until a higher release is finalized.
- **A project whose newer tags have no GitHub release, but an old one does, gets a GitHub release for each tag in between** (at most 99), as section 10 says.
- If the registry fails while plan looks up where an older version was built, that is a warning too, as section 11 says. The research note would stop the command.
- Two tests in `test/cli/pull-requests.test.ts` said that plan does not ask GitHub without a release, and warns once in an outage. They now expect the requests and the second warning that healing adds.
- Section 12 of the guide says that plan's `github-token` is only for pull request data. It is now also needed for healing.

- **A GitHub outage during plan can end healing for good.** The new release goes on, and once it is finalized, healing starts from it. The warning now says so and names the published versions without a tag. Whether plan should stop instead is for the maintainer to decide.
