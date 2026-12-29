# 09: Plan files and default notes

**What to build:** `mergeship plan` writes the plan and useful grouped notes, and gives CI its outputs.

**Blocked by:** 06, 08

**Status:** ready-for-agent

- [ ] `plan.json` matches the schema in section 7, with an empty `heal` list until 11
- [ ] Default notes match section 8, with snapshot tests
- [ ] Pull request data is added when available; when GitHub is down or rate limited, plan warns and continues
- [ ] All outputs and the job summary are written in GitHub Actions
- [ ] No secret or environment value is in the plan
- [ ] Plan without `--dry-run` works, and refuses other branches than the release branch
