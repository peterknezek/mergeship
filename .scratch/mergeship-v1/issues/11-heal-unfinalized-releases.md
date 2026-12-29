# 11: Heal unfinalized releases

**What to build:** The next run completes every release that was published but not finalized, oldest first, even with nothing new to release.

**Blocked by:** 10

**Status:** ready-for-agent

- [ ] Plan lists them in `heal` with default notes for their own range, following section 10
- [ ] With no finalized release, nothing is healed
- [ ] If GitHub releases cannot be read, plan warns and leaves healing to a later run
- [ ] Finalize heals before the new release, and when there is no new release
- [ ] Failure table rows 7 to 10 pass
