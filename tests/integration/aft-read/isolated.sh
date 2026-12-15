#!/bin/bash
# Run inside the project's resource scope. Only the selected inputs enter the sandbox.
set -euo pipefail
if [[ $# != 4 ]]; then
  echo 'Usage: bash isolated.sh NODE AFT_BINARY AFT_PI_PACKAGE PI_MODULES' >&2
  exit 2
fi
root=$(cd "$(dirname "$0")/../../.." && pwd)
scripts=tests/integration/aft-read
fixtures=tests/fixtures/tool-adapters/aft/read
exec bwrap --die-with-parent --unshare-net --unshare-pid --clearenv \
  --ro-bind /usr /usr --ro-bind /bin /bin --ro-bind /lib /lib --ro-bind-try /lib64 /lib64 \
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs /work \
  --ro-bind "$root/$scripts" "/source/$scripts" --ro-bind "$root/$fixtures" "/source/$fixtures" \
  --ro-bind "$(realpath -e "$1")" /inputs/node --ro-bind "$(realpath -e "$2")" /inputs/aft \
  --ro-bind "$(realpath -e "$3")" /inputs/package --ro-bind "$(realpath -e "$4")" /inputs/node_modules \
  --setenv PATH /usr/bin:/bin --setenv SHELL /bin/sh --setenv HOME /tmp --setenv TMPDIR /work --setenv LANG C.UTF-8 \
  --chdir /source /inputs/node --experimental-strip-types "$scripts/run.mjs" /inputs/aft /inputs/package /inputs/node_modules
