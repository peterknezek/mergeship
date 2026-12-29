# 08: Plan against the registry

**What to build:** Plan finds releases that were published but never tagged, and stops early on predictable problems.

**Blocked by:** 01, 07

**Status:** ready-for-agent

- [ ] A local server stands in for GitHub and npm, records every write, can fail in every way the guide's section 17 lists, and can be started on its own and reached from a container
- [ ] The last release is the highest of release tags and stable registry versions built from this history; nothing is read from the registry when publishing is disabled
- [ ] Every preflight row in section 7 is covered, with its message and exit code
- [ ] An out-of-date plan is refused
- [ ] Registry and GitHub addresses come from `NPM_CONFIG_REGISTRY` and `GITHUB_API_URL`
- [ ] Tests never reach the real network
