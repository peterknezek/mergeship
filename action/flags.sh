# shellcheck shell=bash
#
# Turns the inputs of an action into flags of the CLI. The actions source this file. An input
# that is not set gives no flag, so that mergeship.toml and the defaults of the CLI count.

flags=()

# value <flag> <value>
value() {
  if [ -n "$2" ]; then flags+=("$1=$2"); fi
}

# switch <flag> <input> <its value> <the value that adds the flag>
switch() {
  case $3 in
    "$4") flags+=("$1") ;;
    true | false) ;;
    *)
      printf 'error: %s\n       %s\n' "The input $2 must be true or false." \
        'mergeship was not run. Correct the workflow.' >&2
      exit 2
      ;;
  esac
}

# Passes on the input with the registry token, if it is set. It is left in no other variable,
# because mergeship keeps only the known ones from the notes command.
registry_token() {
  if [ -n "$REGISTRY_TOKEN" ]; then export NPM_TOKEN="$REGISTRY_TOKEN"; fi
  unset REGISTRY_TOKEN
}
