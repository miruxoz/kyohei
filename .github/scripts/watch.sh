#!/usr/bin/env bash
# 예약 실행 하나가 약 5시간 반 동안 깨어 있으면서 10분마다 선톡 · 아침 인사 · 일기 차례인지 봄
# (깃허브가 예약 실행을 하루 몇 번만 깨워 줘도 그 사이가 비지 않게. 공개 저장소라 실행 시간은 무료)
# 매번 최신 데이터·코드를 받아서 씀 → 이 파일은 워크플로가 임시 폴더에 복사해서 실행 (받는 중에 바뀌어도 안 깨지게)
set -u
END=$(( $(date +%s) + ${WATCH_MIN:-320} * 60 ))
EVERY=${WATCH_EVERY:-600}
T="$RUNNER_TEMP"
git config user.name 'ai-bot'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'

save() {      # 최신본을 받고 결과만 덧붙여서 올림 (사이트에서 그 사이 보낸 메시지와 안 겹치게)
  [ -f "$T/patch.json" ] || [ -f "$T/usage.json" ] || return 0
  for i in 1 2 3 4 5; do
    git fetch -q origin "$GITHUB_REF_NAME" && git reset -q --hard FETCH_HEAD
    [ -f "$T/patch.json" ] && python .github/scripts/ai.py apply "$T/patch.json"
    [ -f "$T/usage.json" ] && python .github/scripts/ai.py usage "$T/usage.json"
    git add data
    git diff --cached --quiet && { echo '바뀐 것 없음'; return 0; }
    git commit -q -m 'AI: nudge'
    if git push -q origin "HEAD:$GITHUB_REF_NAME"; then
      [ -f "$T/patch.json" ] && touch "$T/saved"
      return 0
    fi
    sleep $((i * 3))
  done
  echo '저장 실패 (다음 차례에 다시)'
}

notify() {    # 저장된 선톡만 폰으로 알림 (실패해도 선톡은 이미 저장됨)
  [ -f "$T/saved" ] || return 0
  python .github/scripts/push.py nudge "$T/patch.json" || return 0
  git add data
  git diff --cached --quiet && return 0
  git commit -q -m '알림: 끝난 기기 정리'
  git push -q origin "HEAD:$GITHUB_REF_NAME" || echo '정리는 다음에'
}

n=0
while :; do
  n=$((n + 1))
  echo "── $n번째 확인 ($(TZ=Asia/Seoul date +%H:%M))"
  git fetch -q origin "$GITHUB_REF_NAME" && git reset -q --hard FETCH_HEAD
  rm -f "$T/patch.json" "$T/usage.json" "$T/saved"
  USAGE_OUT="$T/usage.json" timeout 540 python .github/scripts/ai.py nudge --out "$T/patch.json" || echo '이번 차례 실패'
  save
  notify
  [ $(( $(date +%s) + EVERY )) -ge "$END" ] && break
  sleep "$EVERY"
done
echo '깨어 있는 시간 끝'
