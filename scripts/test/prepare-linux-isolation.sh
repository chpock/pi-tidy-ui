#!/usr/bin/env bash
set -euo pipefail

sources=/etc/apt/sources.list.d/ubuntu.sources
if ! test -s "$sources"; then
  echo "Missing or empty Ubuntu APT sources: $sources" >&2
  exit 1
fi

# Use the runner's Ubuntu mirrors and signing keys, not its unrelated package feeds.
apt=(sudo apt-get -o "Dir::Etc::sourcelist=$sources" -o Dir::Etc::sourceparts=/dev/null)
update_indexes() {
  local delay
  local -a update=("${apt[@]}" --error-on=any --no-list-cleanup update)
  for delay in 5 15; do
    "${update[@]}" && return 0
    echo "apt-get update failed; retrying in ${delay}s" >&2
    sleep "$delay"
  done
  "${update[@]}"
}

update_indexes
"${apt[@]}" install -y bubblewrap

probe=(/usr/bin/bwrap --unshare-user --unshare-net --ro-bind / / -- /usr/bin/true)
if ! "${probe[@]}"; then
  sudo tee /etc/apparmor.d/tidy-test-bwrap >/dev/null <<'PROFILE'
abi <abi/4.0>,
include <tunables/global>
profile tidy-test-bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
}
PROFILE
  sudo apparmor_parser -r /etc/apparmor.d/tidy-test-bwrap
fi
"${probe[@]}"
