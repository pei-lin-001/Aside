#!/bin/bash
# Rebuild every artefact the spike's conclusion rests on:
#   out/compare.html   our reading view next to mammoth
#   out/*.docx         written samples
#   out/pdf/*.pdf      each sample through LibreOffice
#   out/acceptance.json / out/risks.json
# Bounded: each Node step gets a timeout, LibreOffice gets its own in soffice.sh.
set -u
HERE=$(cd "$(dirname "$0")/.." && pwd)
cd "$HERE" || exit 1
RUN="$HERE/lib/run.sh"
status=0

echo "== fixtures"
"$RUN" 120 python3 fixtures/make_fixtures.py || status=1

echo "== compare"
"$RUN" 180 node lib/compare.ts fixtures/thesis.docx out || status=1

echo "== acceptance (writes samples, converts to PDF)"
"$RUN" 300 node lib/acceptance.ts || status=1

echo "== risk matrix"
"$RUN" 180 node lib/risks.ts >/dev/null || status=1

echo "== tests"
"$RUN" 300 node --test "tests/*.test.mjs" >/tmp/docx-spike-tests.log 2>&1 || status=1
grep -E "^ℹ (tests|pass|fail)" /tmp/docx-spike-tests.log

if [ "$status" -ne 0 ]; then
  echo "FAILED (see /tmp/docx-spike-tests.log)" >&2
  exit 1
fi
echo "OK"
