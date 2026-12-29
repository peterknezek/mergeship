# 10: Finalize a release

**What to build:** After a publish, `mergeship finalize` creates the release tag and the GitHub release, and is safe to run again.

**Blocked by:** 09

**Status:** ready-for-agent

- [ ] Every row of the idempotency table in section 10 is one test, except those about healing
- [ ] A refusal is asserted by exit code and by no write received
- [ ] Notes already on a GitHub release are left alone
- [ ] Works without a checkout, and without a registry when publishing is disabled
- [ ] `--make-latest` and `--no-verify-publish` work; an unknown plan schema version is refused
