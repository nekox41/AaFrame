#!/usr/bin/env bash
# Run from network namespace with only a disabled loopback interface.
# Fails before launching a worker if namespace isolation cannot be proved.
set -eu
if [[ "$(awk -F: 'NR>2 {gsub(/ /, "", $1);print $1}' /proc/net/dev)" != lo ]] ||
   [[ "$(wc -l < /proc/net/route)" -gt 1 ]] ||
   [[ -n "$(cat /proc/net/if_inet6)" ]]; then
   echo 'External network isolation not established' >&2
   exit 1
fi
export OMP_NUM_THREADS=2 MKL_NUM_THREADS=2 PYTHONDONTWRITEBYTECODE=1
exec "$@"
