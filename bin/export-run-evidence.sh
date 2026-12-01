#!/usr/bin/env bash
#
# Export task-run evidence from the app's SQLite database into one Markdown
# file, every result wrapped in a code fence. Read-only: the database is
# opened with `sqlite3 -readonly`.
#
# Sections:
#   1. Candidate runs   - exhausted, handed-off and completed runs, with how
#                         many LLM turns each took
#   2. Per-thread dumps - message-kind summary + the conversation as JSON
#                         lines, for explicit threads (-t) or auto-picked ones
#
# Usage:
#   bin/export-run-evidence.sh [-d app.db] [-o out.md] [-n 40] [-k 3]
#                              [-m 2000] [-t THREAD_ID]... [-R]
#
#   -d  database path            (default: $DB or ./app.db)
#   -o  output markdown file     (default: run-evidence.md)
#   -n  rows in the candidate table                       (default: 40)
#   -k  auto-pick: K newest out_of_steps runs + K longest completed runs
#       (default: 3; ignored when -t is given)
#   -m  max chars of each message payload kept; 0 = no limit (default: 2000)
#   -t  thread id to dump; repeatable. Overrides auto-pick.
#   -R  disable the best-effort secret redaction
#
# Message payloads can contain tool output, file contents and credentials.
# Redaction only catches obvious patterns (Bearer tokens, sk-... keys,
# "token"/"password"/"secret"/"api_key" fields). Review the output before
# sharing it or committing it.

set -euo pipefail

DB="${DB:-./app.db}"
OUT="run-evidence.md"
LIMIT=40
PICK=3
MAXCHARS=2000
REDACT=1
THREADS=()

usage() {
  sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

while getopts "d:o:n:k:m:t:Rh" opt; do
  case "$opt" in
    d) DB="$OPTARG" ;;
    o) OUT="$OPTARG" ;;
    n) LIMIT="$OPTARG" ;;
    k) PICK="$OPTARG" ;;
    m) MAXCHARS="$OPTARG" ;;
    t) THREADS+=("$OPTARG") ;;
    R) REDACT=0 ;;
    h) usage 0 ;;
    *) usage 1 ;;
  esac
done

command -v sqlite3 >/dev/null || { echo "error: sqlite3 CLI not found" >&2; exit 1; }
[ -f "$DB" ] || { echo "error: database not found: $DB (use -d)" >&2; exit 1; }

for n in "$LIMIT" "$PICK" "$MAXCHARS"; do
  case "$n" in ''|*[!0-9]*) echo "error: -n, -k and -m must be non-negative integers" >&2; exit 1 ;; esac
done

# Thread ids are interpolated into SQL, so only accept safe characters.
for t in ${THREADS[@]+"${THREADS[@]}"}; do
  case "$t" in *[!A-Za-z0-9_-]*|'') echo "error: invalid thread id: $t" >&2; exit 1 ;; esac
done

q() { sqlite3 -readonly "$DB" "$@"; }

# Fail early, with a clear message, if the schema is not what this script expects.
for probe in \
  "SELECT id, task_id, status, thread_id, failure_reason, handoff_reason, finished_at FROM task_queue LIMIT 0" \
  "SELECT id, title FROM tasks LIMIT 0" \
  "SELECT thread_id, seq, kind, status, payload FROM thread_messages LIMIT 0" \
  "SELECT id, title FROM threads LIMIT 0"; do
  q "$probe" >/dev/null 2>&1 || { echo "error: schema mismatch, this query failed: $probe" >&2; exit 1; }
done

# fence [info-string] < body  -> body inside a code fence that is longer than
# any backtick run inside the body, so message content can't close it early.
fence() {
  local body run n f
  body="$(cat)"
  run="$(printf '%s' "$body" | { grep -o '`\+' || true; } | awk '{ if (length($0) > m) m = length($0) } END { print m + 0 }')"
  n=$(( run >= 3 ? run + 1 : 3 ))
  f="$(printf '`%.0s' $(seq 1 "$n"))"
  printf '%s%s\n%s\n%s\n' "$f" "${1:-}" "$body" "$f"
}

redact() {
  if [ "$REDACT" = 1 ]; then
    sed -E \
      -e 's/(Bearer )[A-Za-z0-9._~+\/=-]{8,}/\1[REDACTED]/g' \
      -e 's/sk-[A-Za-z0-9_-]{8,}/[REDACTED]/g' \
      -e 's/("?(api[_-]?[Kk]ey|[Tt]oken|[Pp]assword|[Ss]ecret|[Aa]uthorization)"?[[:space:]]*[:=][[:space:]]*\\?")[^"\\]{4,}/\1[REDACTED]/g'
  else
    cat
  fi
}

LLM_TURNS_SQL="(SELECT COUNT(*) FROM thread_messages m WHERE m.thread_id = q.thread_id AND m.kind = 'assistant')"

{
  echo "# Run evidence"
  echo
  echo "- Generated: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "- Database: \`$DB\`"
  echo "- Payload cap: $([ "$MAXCHARS" = 0 ] && echo none || echo "$MAXCHARS chars")"
  echo "- Redaction: $([ "$REDACT" = 1 ] && echo "best-effort, on" || echo "off")"
  echo
  echo "## 1. Candidate runs"
  echo
  echo "Exhausted (\`out_of_steps\`), handed-off, and completed runs, newest first."
  echo "\`llm_turns\` counts assistant messages in the run's thread."
  echo
  q -header -column "
    SELECT q.id AS run_id, q.thread_id, t.title, q.status,
           q.failure_reason, q.handoff_reason, q.finished_at,
           $LLM_TURNS_SQL AS llm_turns
    FROM task_queue q JOIN tasks t ON t.id = q.task_id
    WHERE q.thread_id IS NOT NULL
      AND (q.failure_reason = 'out_of_steps' OR q.handoff_reason IS NOT NULL OR q.status = 'done')
    ORDER BY q.finished_at DESC
    LIMIT $LIMIT;" | fence

  # Decide which threads to dump.
  if [ "${#THREADS[@]}" -eq 0 ] && [ "$PICK" -gt 0 ]; then
    PICKED="$(q "
      SELECT thread_id FROM (
        SELECT q.thread_id AS thread_id FROM task_queue q
        WHERE q.failure_reason = 'out_of_steps' AND q.thread_id IS NOT NULL
        ORDER BY q.finished_at DESC LIMIT $PICK
      )
      UNION
      SELECT thread_id FROM (
        SELECT q.thread_id AS thread_id FROM task_queue q
        WHERE q.status = 'done' AND q.thread_id IS NOT NULL
        ORDER BY $LLM_TURNS_SQL DESC LIMIT $PICK
      );")"
    while IFS= read -r line; do
      [ -n "$line" ] && THREADS+=("$line")
    done <<EOF
$PICKED
EOF
  fi

  echo
  echo "## 2. Threads"
  echo

  if [ "${#THREADS[@]}" -eq 0 ]; then
    echo "_No threads selected (no matching runs, and no \`-t\` given)._"
  fi

  for tid in ${THREADS[@]+"${THREADS[@]}"}; do
    case "$tid" in *[!A-Za-z0-9_-]*|'') continue ;; esac
    echo "### Thread \`$tid\`"
    echo
    echo "**Thread and linked run(s)**"
    echo
    q -header -column "
      SELECT th.id AS thread_id, th.title, th.created_at, th.updated_at,
             q.id AS run_id, q.status AS run_status, q.failure_reason, q.handoff_reason, q.summary
      FROM threads th LEFT JOIN task_queue q ON q.thread_id = th.id
      WHERE th.id = '$tid';" | redact | fence
    echo
    echo "**Message kinds**"
    echo
    q -header -column "
      SELECT kind, status, COUNT(*) AS n
      FROM thread_messages WHERE thread_id = '$tid'
      GROUP BY kind, status ORDER BY MIN(seq);" | fence
    echo
    echo "**Conversation** (JSON lines, in order; oversized payloads are truncated to \`payload_text\`)"
    echo
    q "
      SELECT j FROM (
        SELECT seq, json_object('seq', seq, 'kind', kind, 'status', status, 'payload', json(payload)) AS j
        FROM thread_messages
        WHERE thread_id = '$tid'
          AND json_valid(payload)
          AND ($MAXCHARS = 0 OR length(payload) <= $MAXCHARS)
        UNION ALL
        SELECT seq, json_object('seq', seq, 'kind', kind, 'status', status,
                                'payload_chars', length(payload),
                                'payload_text', CASE WHEN $MAXCHARS = 0 THEN payload
                                                     ELSE substr(payload, 1, $MAXCHARS) END) AS j
        FROM thread_messages
        WHERE thread_id = '$tid'
          AND NOT (json_valid(payload) AND ($MAXCHARS = 0 OR length(payload) <= $MAXCHARS))
      ) ORDER BY seq;" 2>&1 | redact | fence json
    echo
  done
} > "$OUT"

echo "wrote $OUT ($(wc -c < "$OUT" | tr -d ' ') bytes, ${#THREADS[@]} thread(s) dumped)"
