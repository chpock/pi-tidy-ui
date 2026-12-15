#!/bin/bash
# Run locally inside the project's verified resource scope.
set -euo pipefail
tool=$1
shift
case "$tool" in read) other='edit' ;; edit) other='read' ;; *) exit 2 ;; esac
root=$(cd "$(/usr/bin/dirname "$0")/../.." && pwd)
scripts=tests/integration/aft-$tool
fixtures=tests/fixtures/tool-adapters/aft
args=() mounts=()
entry=run.mjs
if [[ $# == 2 && $1 == --checks ]]; then
  shift
  entry=checks.mjs
elif [[ $# == 4 || $# == 5 ]]; then
  args=(/inputs/aft /inputs/package /inputs/node_modules)
  mounts=(--ro-bind "$(/usr/bin/realpath -e "$2")" /inputs/aft
          --ro-bind "$(/usr/bin/realpath -e "$3")" /inputs/package
          --ro-bind "$(/usr/bin/realpath -e "$4")" /inputs/node_modules)
  if [[ $# == 5 ]]; then mounts+=(--setenv TIDY_AFT_SELECTION "$5"); fi
else
  echo 'Usage: bash isolated.sh {--checks NODE|NODE AFT_BINARY AFT_PI_PACKAGE PI_MODULES [SELECTION_JSON]}' >&2
  exit 2
fi
exec /usr/bin/bwrap --die-with-parent --unshare-net --unshare-pid --clearenv \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 \
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /work \
  --ro-bind "$root/$scripts" "/source/$scripts" --ro-bind "$root/$fixtures/$tool" "/source/$fixtures/$tool" \
  --ro-bind "$root/$fixtures/$other/index.json" "/source/$fixtures/$other/index.json" \
  --ro-bind "$root/tests/integration/aft-inputs.mjs" /source/tests/integration/aft-inputs.mjs \
  --ro-bind "$root/src/occipital/version.ts" /source/src/occipital/version.ts \
  --ro-bind "$(/usr/bin/realpath -e "$1")" /inputs/node "${mounts[@]}" \
  --setenv PATH /usr/bin:/bin --setenv SHELL /bin/sh --setenv HOME /tmp --setenv TMPDIR /work --setenv LANG C.UTF-8 \
  --chdir /source /inputs/node --experimental-strip-types "$scripts/$entry" "${args[@]}"
