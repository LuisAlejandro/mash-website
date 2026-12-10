#!/usr/bin/env bash
#
# Prove the blog's conditional write against a real Postgres.
#
# The edit contract rests on one claim: the revision comparison and the UPDATE
# are the same statement, so two writers holding the same revision cannot both
# succeed. That claim is about SQL behaviour, not about application code, so it
# is checked by racing two statements on a disposable server rather than mocked.
#
# Run by `make test-revision`, or directly. Needs Docker and the postgres:17
# image; nothing touches a real database.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${POSTGRES_IMAGE:-postgres:17-alpine}"
NAME="mash-post-revision-check-$$"
PORT="${POST_REVISION_PORT:-55439}"
failures=0

log() { printf '%s\n' "$*"; }
pass() { log "ok - $*"; }
fail() { failures=$((failures + 1)); log "not ok - $*"; }

cleanup() {
  docker rm -f "$NAME" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --name "$NAME" \
  -e POSTGRES_PASSWORD=check -e POSTGRES_DB=blog \
  -p "127.0.0.1:${PORT}:5432" "$IMAGE" >/dev/null

for _ in $(seq 1 90); do
  if docker exec "$NAME" pg_isready -U postgres -d blog >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$NAME" pg_isready -U postgres -d blog >/dev/null

psql_file() { docker exec -i "$NAME" psql -U postgres -d blog -v ON_ERROR_STOP=1 -q -f -; }
psql_cmd() { docker exec -i "$NAME" psql -U postgres -d blog -v ON_ERROR_STOP=1 -qtA "$@"; }

psql_file < "$ROOT/drizzle/0000_posts_init.sql" >/dev/null
psql_file < "$ROOT/drizzle/0002_post_revision.sql" >/dev/null
psql_file < "$ROOT/drizzle/0003_post_faqs.sql" >/dev/null

psql_cmd -c "INSERT INTO posts (title, slug, body, status) VALUES ('Race', 'race', 'v1', 'published')" >/dev/null
initial="$(psql_cmd -c "SELECT revision FROM posts WHERE slug = 'race'")"
if [ "$initial" = "0" ]; then pass "a new post starts at revision 0"; else fail "a new post starts at revision 0 (got '$initial')"; fi

# Two writers holding revision 0 race. Exactly one may win.
psql_cmd -c "UPDATE posts SET body = 'writer-a' WHERE slug = 'race' AND status = 'published' AND revision = 0 RETURNING 'a'" > /tmp/mash-rev-a.$$ &
pid_a=$!
psql_cmd -c "UPDATE posts SET body = 'writer-b' WHERE slug = 'race' AND status = 'published' AND revision = 0 RETURNING 'b'" > /tmp/mash-rev-b.$$ &
pid_b=$!
wait "$pid_a" || true
wait "$pid_b" || true
rm -f "/tmp/mash-rev-a.$$" "/tmp/mash-rev-b.$$"

after="$(psql_cmd -c "SELECT revision || '|' || body FROM posts WHERE slug = 'race'")"
if [ "${after%%|*}" = "1" ]; then pass "one conditional write advanced the revision to 1"; else fail "one conditional write advanced the revision to 1 (got '$after')"; fi

# A writer that still holds the old revision must be refused, and must not touch the row.
refused="$(psql_cmd -c "WITH w AS (UPDATE posts SET body = 'stale' WHERE slug = 'race' AND revision = 0 RETURNING 1) SELECT count(*) FROM w")"
if [ "$refused" = "0" ]; then pass "a stale revision writes nothing"; else fail "a stale revision writes nothing (got '$refused' rows)"; fi
untouched="$(psql_cmd -c "SELECT body FROM posts WHERE slug = 'race'")"
if [ "$untouched" != "stale" ]; then pass "a stale revision leaves the newer body intact"; else fail "a stale revision leaves the newer body intact (got '$untouched')"; fi

# Every writer bumps the revision, including one that never mentions it.
psql_cmd -c "UPDATE posts SET title = 'Race renamed' WHERE slug = 'race'" >/dev/null
bumped="$(psql_cmd -c "SELECT revision FROM posts WHERE slug = 'race'")"
if [ "$bumped" = "2" ]; then pass "an admin update bumps the revision without knowing about it"; else fail "an admin update bumps the revision (got '$bumped')"; fi

# A draft is not editable through the published-article contract.
psql_cmd -c "INSERT INTO posts (title, slug, body, status) VALUES ('Draft', 'draft', 'd1', 'draft')" >/dev/null
draft="$(psql_cmd -c "WITH w AS (UPDATE posts SET body = 'd2' WHERE slug = 'draft' AND status = 'published' AND revision = 0 RETURNING 1) SELECT count(*) FROM w")"
if [ "$draft" = "0" ]; then pass "a draft is never updated by the published-article path"; else fail "a draft is never updated (got '$draft' rows)"; fi

# A body-plus-FAQ edit is also one statement, so a stale revision must leave
# both columns alone. This is the publish/edit contract's other half: a post
# that gained FAQs through an edit cannot keep them while losing the body.
psql_cmd -c "INSERT INTO posts (title, slug, body, status) VALUES ('Faq race', 'faq-race', 'v1', 'published')" >/dev/null
psql_cmd -c "UPDATE posts SET body = 'v2', faqs = '[{\"question\":\"Q1\",\"answer\":\"A1\"}]'::jsonb WHERE slug = 'faq-race' AND status = 'published' AND revision = 0 RETURNING 1" >/dev/null
both="$(psql_cmd -c "SELECT revision || '|' || body || '|' || (faqs->0->>'question') FROM posts WHERE slug = 'faq-race'")"
if [ "$both" = "1|v2|Q1" ]; then pass "a body-plus-FAQ edit updates both at the expected revision"; else fail "a body-plus-FAQ edit updates both at the expected revision (got '$both')"; fi

stale_faq="$(psql_cmd -c "WITH w AS (UPDATE posts SET body = 'v3', faqs = '[{\"question\":\"Q2\",\"answer\":\"A2\"}]'::jsonb WHERE slug = 'faq-race' AND revision = 0 RETURNING 1) SELECT count(*) FROM w")"
if [ "$stale_faq" = "0" ]; then pass "a stale revision changes neither the body nor the FAQs"; else fail "a stale revision changes neither the body nor the FAQs (got '$stale_faq' rows)"; fi
untouched_faq="$(psql_cmd -c "SELECT body || '|' || (faqs->0->>'question') FROM posts WHERE slug = 'faq-race'")"
if [ "$untouched_faq" = "v2|Q1" ]; then pass "a stale revision leaves the newer body and FAQs intact"; else fail "a stale revision leaves the newer body and FAQs intact (got '$untouched_faq')"; fi

# FAQs are optional: the column stays NULL until something publishes them.
psql_cmd -c "INSERT INTO posts (title, slug, body, status) VALUES ('No faq', 'no-faq', 'b', 'published')" >/dev/null
nullable="$(psql_cmd -c "SELECT coalesce(faqs::text, 'null') FROM posts WHERE slug = 'no-faq'")"
if [ "$nullable" = "null" ]; then pass "a post without FAQs stores SQL NULL"; else fail "a post without FAQs stores SQL NULL (got '$nullable')"; fi

if [ "$failures" -gt 0 ]; then
  log "$failures check(s) failed"
  exit 1
fi
log "post revision contract verified"
