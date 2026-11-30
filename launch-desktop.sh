#!/bin/sh
# Stable desktop entry point (Terminal=false). Never replaced by updates: keep it
# minimal. Output goes to .local/logs/launcher.log; failures are shown as a
# desktop notification instead of a vanished terminal.
# The restrictive umask is applied locally only: launch.sh and the server it
# starts must keep the user's umask (runner files must be readable by the container).
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd) || exit 1
cd -- "$ROOT" || exit 1
LOGDIR="$ROOT/.local/logs"
LOG="$LOGDIR/launcher.log"
( umask 077; mkdir -p -- "$LOGDIR" && chmod 700 "$LOGDIR" ) 2>/dev/null
if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1048576 ]; then
  mv -f -- "$LOG" "$LOG.1" 2>/dev/null
fi
START=0
( umask 077; : >> "$LOG" ) 2>/dev/null
[ -f "$LOG" ] && START=$(wc -c < "$LOG")

notify() {
  title=$1
  message=$2
  # notify-send and kdialog interpret markup; zenity gets --no-markup instead.
  escaped=$(printf '%s' "$message" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g')
  if command -v notify-send >/dev/null 2>&1 && notify-send -a Ft_Next -u critical -- "$title" "$escaped" >/dev/null 2>&1; then
    return 0
  fi
  if command -v zenity >/dev/null 2>&1; then
    zenity --error --no-markup --title "$title" --text "$message" >/dev/null 2>&1 &
    return 0
  fi
  if command -v kdialog >/dev/null 2>&1; then
    kdialog --title "$title" --error "$escaped" >/dev/null 2>&1 &
    return 0
  fi
  # macOS: constant AppleScript, title and message travel as argv items.
  if [ -x /usr/bin/osascript ]; then
    /usr/bin/osascript -e 'on run argv' -e 'display alert (item 1 of argv) message (item 2 of argv) as critical' -e 'end run' \
      "$title" "$message" >/dev/null 2>&1 &
    return 0
  fi
  return 1
}

# The launcher is quiet on success; this script reports failures itself.
FT_NEXT_NOTIFY=0 sh "$ROOT/launch.sh" >>"$LOG" 2>&1 </dev/null
STATUS=$?
[ "$STATUS" -eq 0 ] && exit 0

# A concurrent launch or an update in progress may already own a live instance.
NODE="$ROOT/runtime/bin/node"
if [ -f "$ROOT/.local/updates/recovery.json" ]; then
  NODE="$ROOT/.local/updater-runtime/node"
fi
if [ -x "$NODE" ] && [ -f "$ROOT/scripts/supervisor.mjs" ] &&
   "$NODE" "$ROOT/scripts/supervisor.mjs" --open >>"$LOG" 2>&1 </dev/null; then
  exit 0
fi

DETAIL=$(tail -c "+$((START + 1))" "$LOG" 2>/dev/null | grep -v '^[[:space:]]*at ' | tail -n 5)
notify "Ft_Next n'a pas pu démarrer" "$DETAIL
Journal : $LOG" || echo "Ft_Next n'a pas pu démarrer. Journal : $LOG" >&2
exit "$STATUS"
