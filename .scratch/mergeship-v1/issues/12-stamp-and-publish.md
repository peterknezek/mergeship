# 12: Stamp and publish

**What to build:** One command stamps the planned version and publishes it, and is safe to run again.

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] `stamp` changes only the version and `gitHead`, keeps formatting, and never commits
- [ ] `publish` follows section 9 in order: already published, out of date, identity, stamp, publish, confirm
- [ ] The package manager is detected, with a logged fallback to npm where 01 says it is needed
- [ ] A rejected identity leaves no trace
- [ ] Failure table rows 5 to 7 and 14 pass against the local server; nothing reaches the real registry
