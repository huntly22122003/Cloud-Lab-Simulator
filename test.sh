#!/bin/bash
# Chạy mọi bộ test song song, file tạm nằm trong dự án.
cd "$(dirname "$0")"; mkdir -p .tmp
export TMPDIR="$PWD/.tmp"; T=$(cygpath -w "$TMPDIR"); export TEMP=$T TMP=$T
names=(chain agent signature account); pids=(); bad=0
for n in "${names[@]}"; do node --test "test/$n.test.mjs" > ".tmp/$n.log" 2>&1 & pids+=($!); done
for i in "${!names[@]}"; do
  n=${names[$i]}
  if wait "${pids[$i]}"; then echo "ĐẠT  $n ($(grep -c '^✔' ".tmp/$n.log") test)"; else bad=1; echo "HỎNG $n"; sed -n '/failing tests/,$p' ".tmp/$n.log" | head -60; fi
done
exit $bad
