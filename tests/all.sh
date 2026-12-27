#!/bin/bash
# Runs every scenario in parallel, one browser process each. Default: both browsers.
#   all.sh                          webkit and chromium
#   ONE_PROCESS=1 all.sh chromium   where the machine blocks browser helper processes
cd "$(dirname "$0")" || exit 1
export PLAYWRIGHT_BROWSERS_PATH="$PWD/../.browsers"
py=../.venv/bin/python; mkdir -p .work
$py -c 'import fake; fake.prepare()' || exit 1
rc=0
for b in ${@:-webkit chromium}; do
  pids=(); outs=()
  for g in ${ONLY:-signin names browse looks big controls ten_loop ten_plain expired old_link bad offline stops back art locked_art covers faces saved nope songs playlists resume}; do
    o=".work/$b-$g.txt"; outs+=("$o")
    perl -e 'alarm 100; exec @ARGV' $py run.py $b $g >"$o" 2>&1 & pids+=($!)
  done
  for i in "${!pids[@]}"; do wait "${pids[$i]}" || { rc=1; grep -q FAIL "${outs[$i]}" || echo "FAIL $b: stopped or timed out" >>"${outs[$i]}"; }; done
  cat "${outs[@]}"
done
[ $rc = 0 ] && echo "ALL PASSED" || echo "SOMETHING FAILED"
exit $rc
