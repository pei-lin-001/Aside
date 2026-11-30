#!/bin/bash
# Convert .docx files to PDF with LibreOffice, bounded in time.
# usage: lib/soffice.sh OUTDIR file1.docx [file2.docx ...]
# Each file gets its own LibreOffice user profile so parallel/leftover
# instances never block on a lock; every job is killed after $MAX_WAIT seconds.
set -u
OUTDIR=${1:?outdir}
shift
MAX_WAIT=${MAX_WAIT:-60}
mkdir -p "$OUTDIR"
status=0
for f in "$@"; do
  base=$(basename "$f" .docx)
  profile="/tmp/spike-lo-profile-$base-$$"
  rm -rf "$profile"
  soffice --headless --norestore -env:UserInstallation="file://$profile" \
    --convert-to pdf --outdir "$OUTDIR" "$f" >"$OUTDIR/$base.log" 2>&1 &
  pid=$!
  waited=0
  while kill -0 "$pid" 2>/dev/null && [ "$waited" -lt "$MAX_WAIT" ]; do
    sleep 1
    waited=$((waited + 1))
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -9 "$pid" 2>/dev/null
    wait "$pid" 2>/dev/null
    echo "TIMEOUT $f after ${MAX_WAIT}s" >&2
    status=1
  else
    wait "$pid" 2>/dev/null
    code=$?
    if [ -s "$OUTDIR/$base.pdf" ]; then
      echo "OK $base.pdf"
    else
      echo "FAILED $f (exit $code)" >&2
      cat "$OUTDIR/$base.log" >&2
      status=1
    fi
  fi
  rm -rf "$profile"
done
exit $status
