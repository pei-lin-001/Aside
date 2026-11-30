#!/bin/bash
# Run a command with a hard timeout (macOS has no coreutils `timeout`).
# usage: lib/run.sh SECONDS cmd args...
set -u
limit=${1:?seconds}
shift
"$@" &
pid=$!
waited=0
while kill -0 "$pid" 2>/dev/null && [ "$waited" -lt "$limit" ]; do
  sleep 1
  waited=$((waited + 1))
done
if kill -0 "$pid" 2>/dev/null; then
  kill -9 "$pid" 2>/dev/null
  wait "$pid" 2>/dev/null
  echo "TIMEOUT after ${limit}s: $*" >&2
  exit 124
fi
wait "$pid"
