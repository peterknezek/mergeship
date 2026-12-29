# 10: Finalize a release

**What to build:** After a publish, `mergeship finalize` creates the release tag and the GitHub release, and is safe to run again.

**Blocked by:** 09

**Status:** done

- [x] Every row of the idempotency table in section 10 is one test, except those about healing
- [x] A refusal is asserted by exit code and by no write received
- [x] Notes already on a GitHub release are left alone
- [x] Works without a checkout, and without a registry when publishing is disabled
- [x] `--make-latest` and `--no-verify-publish` work; an unknown plan schema version is refused

## Comments

For the tickets that build on this one:

- Healing (11): `finalizeRelease` in `src/commands/finalize.ts` confirms, tags and presents one release, and takes a `HealEntry`. Finalize ignores `heal` until then: without a new release it exits 0. Still to do: check the branch for every `heal` SHA, and call it for each entry before the planned release. **Its errors say "Nothing was changed." when nothing was changed for that release**, so once an earlier one was healed, that line must change.
- `--make-latest` is given to every release. `auto` compares with the release that GitHub shows as latest, so healing an older release does not take the mark away.
- `writeJson` in `src/adapters/http.ts` sends a write, and looks for its result before sending it again.
- Publish (12): `openNamed(name, platform).find(version)` in `src/commands/published.ts` reads one version, and `confirmPublished` in `src/commands/confirm.ts` waits for it.
- Local server: a failure `"lost"` carries out the request but answers 502. `branches` and `annotated` are new in its state.

For the maintainer:

- **`plan.json` has a new required field, `package`**: the name on the registry, or `null` if publishing is disabled. Finalize has no checkout, so it cannot read either from `package.json` or `mergeship.toml`. It is required, because a missing name must not turn the check off. The schema in section 7 of the guide does not show it yet.
- Finalize waits up to 15 seconds for a version to show up, not the 60 seconds of publish: publish has waited already, and running finalize again is safe. A version published by another command could need that re-run.
- `make_latest` is `legacy`, so GitHub decides, if the latest GitHub release has no tag of the same prefix.
- A plan of another repository than `GITHUB_REPOSITORY` is refused with exit 2, and so is a missing `GITHUB_TOKEN`.
- That `GITHUB_TOKEN` can or cannot be put on the bypass list of a ruleset is not documented. The sandbox (15) must show it, and also the exact status GitHub answers with. Finalize explains 409, 422 and any message about rules as a possible ruleset.
