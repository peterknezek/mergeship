# 02: Record semantic-release's behaviour

**What to build:** A maintainer who migrates gets the same versions apart from documented differences. Run semantic-release in dry-run mode on throwaway local repositories and commit the results as data.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] A fixture file holds commit ranges with the version semantic-release gives for each
- [ ] Ranges that hit a deliberate difference are in a separate list with both expected versions
- [ ] Confirms or corrects each "to be confirmed" row and each semantic-release question in the guide's section 20
- [ ] The generator is committed with its exact semantic-release version, and semantic-release is not a dependency of mergeship
- [ ] Nothing is sent to a real remote or registry
