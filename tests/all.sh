#!/bin/bash
# Every suite, in one go. Fails on the first suite that fails.
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
for t in stability round update features batch resume share capture startup digits; do
  printf '%-10s ' "$t"
  if timeout 120 node "tests/$t.test.js" > /tmp/t.log 2>&1; then
    tail -1 /tmp/t.log
  else
    tail -3 /tmp/t.log; fail=1
  fi
done
printf '%-10s ' ui
if timeout 150 node tests/ui.test.js > /tmp/t.log 2>&1; then tail -1 /tmp/t.log; else tail -3 /tmp/t.log; fail=1; fi
[ "$fail" = 0 ] && echo "ALL SUITES PASSED" || echo "SOME SUITES FAILED"
exit $fail
