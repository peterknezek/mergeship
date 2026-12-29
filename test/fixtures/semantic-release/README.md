# What semantic-release does

`compatibility.json` holds commit ranges and the version semantic-release 26.0.3 gives for each, with its default rules. Every version comes from a real dry run. Do not edit the file by hand.

- `same`: mergeship must give `expected` too.
- `different`: a deliberate difference (section 20 of the guide). semantic-release gives `semanticRelease`, mergeship must give `mergeship`, and `why` names mergeship's rule.

Every range has:

- `last`: the last release, or `null` for a project without one.
- `commits`: the commits since then, oldest first, each with its `sha` and full `message`. Reverts name these SHAs.

A version of `null` means no release.

## Generating it again

Change the ranges in `ranges.ts`. It also holds the versions mergeship must give where the two differ, taken from the guide. The generator stops if such a range turns out not to differ. A range without one goes under `same`, so check new entries there against the guide.

semantic-release is not a dependency of mergeship. Install it in a folder outside the repository. It needs Node.js 26.13 or newer on the PATH.

```sh
folder=$(mktemp -d)
npm install --prefix "$folder" --ignore-scripts --before=2026-12-29 semantic-release@26.0.3
bun test/fixtures/semantic-release/generate.ts "$folder"
bun run format
```

The runs use throwaway repositories with a local bare remote, only the commit analyzer, and an environment without tokens. Nothing is sent anywhere.
