#!/usr/bin/env bash
# Healthcheck for the Discord logger dashboard + bot connection.
# Sends a Discord webhook notification on state transitions when a webhook is available.
set -uo pipefail

HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:18440/healthz}"
STATE_FILE="${HEALTH_STATE_FILE:-/var/lib/discord-logger-health.state}"
WEBHOOK_CONF="${HEALTH_WEBHOOK_CONF:-/etc/prohosting-backup.conf}"

if body=$(curl -fsS --max-time 10 "$HEALTH_URL" 2>/dev/null); then
  healthy=1
else
  healthy=0
  body="Healthcheck request failed (dashboard unreachable?)"
fi

prev="unknown"
if [ -r "$STATE_FILE" ]; then
  prev="$(cat "$STATE_FILE" 2>/dev/null || echo unknown)"
fi

notify() {
  local message="$1"
  local webhook=""
  if [ -r "$WEBHOOK_CONF" ]; then
    webhook="$(grep -E '^DISCORD_WEBHOOK=' "$WEBHOOK_CONF" | tail -1 | cut -d= -f2- | tr -d '\r')"
  fi
  [ -n "$webhook" ] || return 0
  jq -nc --arg content "$message" '{content:$content}' \
    | curl -fsS -m 20 -H 'Content-Type: application/json' -d @- "$webhook" >/dev/null 2>&1 \
    || echo "WARN: Discord notification failed" >&2
}

if [ "$healthy" = "1" ]; then
  echo "OK: $body"
  new_state="ok"
  if [ "$prev" != "ok" ] && [ "$prev" != "unknown" ]; then
    notify "✅ Discord Logger wieder online: $body"
  fi
else
  echo "FAIL: $body"
  new_state="fail"
  if [ "$prev" != "fail" ]; then
    notify "🚨 Discord Logger Healthcheck fehlgeschlagen: $body"
  fi
fi

mkdir -p "$(dirname "$STATE_FILE")"
printf '%s\n' "$new_state" > "$STATE_FILE"
[ "$healthy" = "1" ]
