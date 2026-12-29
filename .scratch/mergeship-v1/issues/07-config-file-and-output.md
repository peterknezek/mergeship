# 07: Config file and output

**What to build:** A maintainer can change defaults in `mergeship.toml`, and a script can read results as JSON.

**Blocked by:** 05

**Status:** done

- [x] All keys in the guide's section 14 are read and validated at the start of every command
- [x] An unknown key exits 2 and suggests the closest known one; a wrong type names the key, the expected type and the value
- [x] Flags win over the file, which wins over defaults. No key has an environment variable in version 1, so the environment has no place in this order yet
- [x] `--json`, `--quiet`, `--verbose`, `--no-color`, `NO_COLOR` and `--config` work as in section 13
- [x] Tokens are never accepted as flags and are masked in all output

## Comments

- The environment was dropped from the precedence criterion when version 1 was complete, because no key of the config file got an environment variable. The first one that does goes to `withDefaults`, between the file and the flags.
- `help` and `--version` do not read the config file, so they work next to a broken one.
- With `--json`, a failed command prints nothing to standard output. The exit code and standard error tell what happened. The guide does not say.
- `--config` is relative to the current folder, not to `--cwd`.
- The default config file is looked up in the repository root, also from a subfolder (done in 08). `--verbose` shows which file is used.
- A command's own flags must come after the command. Global flags can come before it.
- `--plan-dir` and the plan flags `--notes-command` and `--notes-timeout` are left to the tickets that use them. A flag that names a config key in `setting` is checked by the same rule as the key.
