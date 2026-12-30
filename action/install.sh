# shellcheck shell=bash
#
# Downloads and verifies the mergeship binary that belongs to the ref in `uses:`, and sets the
# output `binary` to its path. The first step of every action sources this file. It never runs the
# binary, and it stops the job when anything is not as expected.
#
# Works with what GitHub's runners ship: bash 3.2 (macOS) or newer, curl, jq and gh.
#
# Reads ACTION_REPOSITORY, ACTION_REF, REQUIRE_ATTESTATION and TOKEN (which may be empty), and
# what the runner sets.

set -euo pipefail

# The only workflow and branch whose builds are accepted. The release workflow of mergeship must
# be this file, and must run on this branch.
readonly RELEASE_WORKFLOW=.github/workflows/release.yml
readonly RELEASE_BRANCH=main

fail() {
  printf 'error: %s\n       mergeship was not run. %s\n' "$1" "$2" >&2
  exit 1
}

# Prints a path of the runner in the form that bash on Windows needs.
unix_path() {
  if command -v cygpath > /dev/null; then cygpath -u "$1"; else printf '%s\n' "$1"; fi
}

# Runs jq without the carriage returns that it adds on Windows.
json() {
  jq -r "$@" | tr -d '\r'
}

# Saves $1 as the file $2 and prints the HTTP status. The token goes through standard input,
# because everyone on the machine can read a command line. curl does not pass it on to another
# host.
download() {
  local url=$1 file=$2 token=${3:-} protocols='=https'
  # Only a test server has an address without https.
  case $api in http://*) protocols='=http,https' ;; esac
  if [ -n "$token" ]; then printf 'header = "Authorization: Bearer %s"\n' "$token"; fi |
    curl -q --config - --silent --show-error --location --proto "$protocols" \
      --retry 2 --connect-timeout 20 --max-time 600 \
      --output "$file" --write-out '%{http_code}' "$url"
}

# Asks the GitHub API for $1 and saves the answer as $2. Fails with $3 if there is no such thing.
ask_github() {
  local url="$api/repos/$ACTION_REPOSITORY/$1" status
  # shellcheck disable=SC2153 # TOKEN comes from the action.
  status=$(download "$url" "$2" "$TOKEN") ||
    fail "GitHub cannot be reached at $url." 'Run the job again later.'
  case $status in
    200) ;;
    404) fail "$3" "$pin" ;;
    *) fail "GitHub answered $status at $url." 'Run the job again later.' ;;
  esac
}

is_version() {
  local number='(0|[1-9][0-9]*)'
  [[ $1 =~ ^v$number\.$number\.$number$ ]]
}

# Sets `tag` to the release tag that belongs to the ref, and `commit` to its commit.
find_release() {
  local ref=${ACTION_REF#refs/tags/} page=1 sha name found=0 count
  : > "$work/tags"
  while :; do
    ask_github "tags?per_page=100&page=$page" "$work/page.json" \
      "There is no repository $ACTION_REPOSITORY."
    { json '.[] | "\(.commit.sha) \(.name)"' "$work/page.json" >> "$work/tags" &&
      count=$(json length "$work/page.json"); } ||
      fail 'GitHub gave a list of tags that cannot be read.' 'Run the job again later.'
    [ "$count" -eq 100 ] || break
    page=$((page + 1))
  done

  commit=
  if [[ $ref =~ ^[0-9a-fA-F]{40}$ ]]; then
    commit=$(printf '%s' "$ref" | tr A-F a-f)
  else
    while read -r sha name; do
      if [ "$name" = "$ref" ]; then commit=$sha; fi
    done < "$work/tags"
  fi
  [[ $commit =~ ^[0-9a-f]{40}$ ]] ||
    fail "$ref is neither a tag of $ACTION_REPOSITORY nor a full commit SHA." "$pin"

  if is_version "$ref"; then
    tag=$ref
    return
  fi
  while read -r sha name; do
    if [ "$sha" = "$commit" ] && is_version "$name"; then
      tag=$name
      found=$((found + 1))
    fi
  done < "$work/tags"
  [ "$found" -ne 0 ] ||
    fail "$ref is the commit $commit, which is not a release of $ACTION_REPOSITORY." "$pin"
  [ "$found" -eq 1 ] ||
    fail "$ref is the commit $commit, which has more than one release tag." "$pin"
}

# Downloads the asset $1 of the GitHub release as the file $2.
download_asset() {
  local url status
  # shellcheck disable=SC2016 # $name is a variable of jq.
  url=$(json --arg name "$1" '.assets[] | select(.name == $name) | .browser_download_url' \
    "$work/release.json") ||
    fail "The GitHub release $tag cannot be read." 'Run the job again later.'
  [ -n "$url" ] ||
    fail "The GitHub release $tag of $ACTION_REPOSITORY has no file $1." \
      'If it is only some minutes old, run the job again later.'
  # Without the token: the files are public.
  status=$(download "$url" "$2") ||
    fail "$url cannot be downloaded." 'Run the job again later.'
  [ "$status" = 200 ] ||
    fail "GitHub answered $status at $url." 'Run the job again later.'
}

check_checksum() {
  local hash name expected='' actual
  while read -r hash name; do
    if [ "${name#\*}" = "$asset" ]; then expected="$expected$hash"; fi
  done < <(tr -d '\r' < "$work/checksums.txt")
  # Two lines for one file give 128 digits.
  [[ $expected =~ ^[0-9a-f]{64}$ ]] ||
    fail "checksums.txt of $tag has no valid line for $asset." "$report"
  if command -v sha256sum > /dev/null; then
    actual=$(sha256sum < "$binary")
  else
    actual=$(shasum -a 256 < "$binary")
  fi
  [ "${actual%% *}" = "$expected" ] ||
    fail "The checksum of $origin is ${actual%% *}, but checksums.txt of $tag says $expected." "$report"
}

# A valid attestation proves that a workflow run on GitHub built exactly this file: the release
# workflow, as it is on the release branch of this repository, for the commit of the release, on
# a machine of GitHub. So it also refuses the real binary of another release. It does not prove
# that the source is harmless.
check_attestation() {
  local answer line
  if ! command -v gh > /dev/null; then
    if [ "$REQUIRE_ATTESTATION" = true ] || [ "${RUNNER_ENVIRONMENT:-}" = github-hosted ]; then
      fail 'The build attestation cannot be verified, because the GitHub CLI (gh) is missing.' \
        'Install gh in the image of this job.'
    fi
    echo 'warning: The build attestation was not verified, because the GitHub CLI (gh) is missing.' >&2
    verified=checksum
    return
  fi
  # The empty folder keeps the settings of a self-hosted machine out.
  answer=$(GH_TOKEN=$TOKEN GH_CONFIG_DIR=$work/gh gh attestation verify "$binary" \
    --hostname github.com \
    --repo "$ACTION_REPOSITORY" \
    --cert-identity "https://github.com/$ACTION_REPOSITORY/$RELEASE_WORKFLOW@refs/heads/$RELEASE_BRANCH" \
    --source-ref "refs/heads/$RELEASE_BRANCH" \
    --source-digest "$commit" \
    --deny-self-hosted-runners \
    --predicate-type https://slsa.dev/provenance/v1 2>&1) || {
    # No line starts with text from outside, because the runner could take it for a command.
    while IFS= read -r line; do printf 'gh: %s\n' "$line"; done <<< "$answer" >&2
    fail "There is no valid build attestation for $origin." \
      "If gh could not reach GitHub, run the job again. If gh does not know a flag, update it. Otherwise: $report"
  }
  verified='checksum and attestation'
}

install() {
  local os arch extension='' tool cached=''
  [ -n "$ACTION_REPOSITORY" ] && [ -n "$ACTION_REF" ] ||
    fail 'The action does not know its own version, because it was called by a local path.' "$pin"
  case $REQUIRE_ATTESTATION in
    true | false) ;;
    *) fail 'The input require-attestation must be true or false.' 'Correct the workflow.' ;;
  esac
  # They would end the line in the settings of curl.
  case $TOKEN in
    *[\"\\[:space:]]*) fail 'The GitHub token has a character that no token has.' 'Check the token.' ;;
  esac
  for tool in curl jq; do
    command -v "$tool" > /dev/null ||
      fail "The program $tool is missing." 'Install it in the image of this job.'
  done
  case $RUNNER_OS in
    Linux) os=linux ;;
    macOS) os=darwin ;;
    Windows) os=windows extension=.exe ;;
    *) os=$RUNNER_OS ;;
  esac
  arch=$(printf '%s' "$RUNNER_ARCH" | tr '[:upper:]' '[:lower:]')
  case $os-$arch in
    linux-x64 | linux-arm64 | darwin-arm64 | darwin-x64 | windows-x64) ;;
    *) fail "There is no mergeship binary for $os-$arch." 'Use another runner.' ;;
  esac

  work=$(mktemp -d "$(unix_path "$RUNNER_TEMP")/mergeship.XXXXXX")
  find_release
  ask_github "releases/tags/$tag" "$work/release.json" \
    "The tag $tag of $ACTION_REPOSITORY has no GitHub release."
  asset=mergeship-${tag#v}-$os-$arch$extension
  binary=$work/$asset
  download_asset checksums.txt "$work/checksums.txt"

  # Another job can change a cached file at any time, so what is verified and run is a copy.
  if [ -n "${RUNNER_TOOL_CACHE:-}" ]; then
    cached=$(unix_path "$RUNNER_TOOL_CACHE")/mergeship/$ACTION_REPOSITORY/${tag#v}/$asset
  fi
  if [ -f "$cached" ]; then
    origin="the cached file $cached"
    cp "$cached" "$binary"
  else
    origin="the file $asset"
    download_asset "$asset" "$binary"
  fi
  check_checksum
  check_attestation
  chmod +x "$binary"
  if [ -n "$cached" ] && [ ! -f "$cached" ]; then
    # Only saves time, so it may fail. The last step is atomic.
    { mkdir -p "${cached%/*}" && cp "$binary" "$cached.$$" && mv -f "$cached.$$" "$cached"; } ||
      echo 'The binary could not be cached.' >&2
  fi

  printf 'binary=%s\n' "$binary" >> "$GITHUB_OUTPUT"
  echo "mergeship ${tag#v} for $os-$arch: $verified verified" >&2
}

api=${GITHUB_API_URL%/}
readonly pin="Use a release tag of mergeship, such as v1 or v1.2.3, or the commit SHA of one."
readonly report="Do not run this file, and report it to the maintainers of mergeship."
install
