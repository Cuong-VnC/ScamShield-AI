#!/usr/bin/env bash
# D-06: kiểm tra web và API. Lỗi -> mở issue "uptime" (GitHub gửi email cho người theo dõi repo),
# gửi Discord nếu có DISCORD_WEBHOOK_URL, và thoát mã 1. Chạy lại bình thường -> đóng issue.
# Cần: curl, gh (GH_TOKEN, GH_REPO).
set -uo pipefail

WEB_URL=${WEB_URL:-https://gaost25uytingiare.vercel.app/}
API_HEALTH_URL=${API_HEALTH_URL:-https://scamshield-ai-be.onrender.com/health}
ATTEMPTS=${ATTEMPTS:-3}
RETRY_DELAY=${RETRY_DELAY:-30}
MAX_TIME=${MAX_TIME:-180}   # cold start Render đo được ~122s

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# check <tên> <url> <chuỗi bắt buộc có trong nội dung>
check() {
  local name=$1 url=$2 expect=$3 code i
  for ((i = 1; i <= ATTEMPTS; i++)); do
    : > "$tmp/body"
    code=$(curl -sS -L -o "$tmp/body" -w '%{http_code}' --max-time "$MAX_TIME" "$url") || true
    if [ "$code" = "200" ] && grep -q -- "$expect" "$tmp/body"; then
      echo "OK   $name ($url)"
      return 0
    fi
    echo "Lần $i: $name -> HTTP $code"
    [ "$i" -lt "$ATTEMPTS" ] && sleep "$RETRY_DELAY"
  done
  errors+="- **$name** lỗi (HTTP $code, cần có \`$expect\`): $url"$'\n'
  return 1
}

notify() {
  [ -n "${DISCORD_WEBHOOK_URL:-}" ] || return 0
  # Nội dung chỉ gồm chữ cố định và số issue nên không cần escape JSON.
  curl -sS -m 20 -H 'Content-Type: application/json' \
    -d "{\"content\":\"$1\"}" "$DISCORD_WEBHOOK_URL" >/dev/null || echo "Không gửi được Discord"
}

errors=""
check "Web" "$WEB_URL" "ScamShield"
check "API" "$API_HEALTH_URL" '"models_loaded":true'

gh label create uptime --color B60205 --description "Web/API sập" --force >/dev/null 2>&1 || true
open_issue=$(gh issue list --label uptime --state open --limit 1 --json number --jq '.[0].number // empty') || {
  echo "Không đọc được danh sách issue"; open_issue=""; }
now=$(date -u '+%Y-%m-%d %H:%M UTC')

if [ -n "$errors" ]; then
  if [ -z "$open_issue" ]; then
    gh issue create --label uptime --title "ScamShield-AI đang lỗi ($now)" \
      --body "$errors
Cách xem log: docs/OPERATIONS.md"
    notify "🔴 ScamShield-AI đang lỗi ($now). Xem issue 'uptime' trên GitHub."
  else
    echo "Issue #$open_issue vẫn đang mở, không tạo thêm."
  fi
  printf '%s' "$errors"
  exit 1
fi

if [ -n "$open_issue" ]; then
  gh issue close "$open_issue" --comment "Đã hoạt động lại lúc $now."
  notify "🟢 ScamShield-AI đã hoạt động lại ($now), đóng issue #$open_issue."
fi
