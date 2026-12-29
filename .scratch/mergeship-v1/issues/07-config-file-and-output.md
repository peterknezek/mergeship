# 07: Config file and output

**What to build:** A maintainer can change defaults in `mergeship.toml`, and a script can read results as JSON.

**Blocked by:** 05

**Status:** ready-for-agent

- [ ] All keys in the guide's section 14 are read and validated at the start of every command
- [ ] An unknown key exits 2 and suggests the closest known one; a wrong type names the key, the expected type and the value
- [ ] Flags win over environment, which wins over the file, which wins over defaults
- [ ] `--json`, `--quiet`, `--verbose`, `--no-color`, `NO_COLOR` and `--config` work as in section 13
- [ ] Tokens are never accepted as flags and are masked in all output
