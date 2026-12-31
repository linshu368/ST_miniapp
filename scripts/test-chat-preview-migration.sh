#!/usr/bin/env bash
# 20261230_chat_preview_without_markup 本地隔离验证：生产现行函数原文（核对 md5）→ 执行 → 新回复、改回复、存量重算 → 重跑 → 原文漂移时整份回滚。
# 只用一次性、无网络的本地 Postgres 17 容器，不连 TEST 或生产。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/packages/shared/migrations"
box="st-chat-preview-${RANDOM}-$$"
trap 'docker rm -f "$box" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$box" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 60); do
  if [[ "$(docker logs "$box" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$box" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 0.5
done
run() { local db="$1"; shift; docker exec -i "$box" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
originals() { awk '/^CREATE OR REPLACE FUNCTION experience\.(change_chat_message|tf_refresh_chat_session_stats_from_history)/{on=1} on{print} on&&/\$[a-z]*\$;[[:space:]]*$/{on=0}' "$MIG/20261102_chat_message_overrides.sql"; }
baseline() {
  docker exec "$box" createdb -U postgres "$1"
  { cat <<'SQL'
CREATE SCHEMA app_core; CREATE SCHEMA experience;
CREATE TABLE app_core.advanced_card_drafts (character_id uuid PRIMARY KEY);
CREATE TABLE experience.chat_sessions (id uuid PRIMARY KEY, user_id uuid, character_id uuid, message_count integer DEFAULT 0,
  last_message_at timestamptz, last_message_preview text, updated_at timestamptz, deleted_at timestamptz);
CREATE TABLE experience.chat_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid, turn_index integer,
  user_input text, assistant_reply text, status text DEFAULT 'success', created_at timestamptz DEFAULT now());
CREATE TABLE experience.chat_message_overrides (session_id uuid, message_id uuid, role text, content text, deleted boolean,
  version integer, updated_at timestamptz, PRIMARY KEY (session_id, message_id, role));
CREATE VIEW experience.session_chat_history AS
SELECT h.id, h.session_id, h.turn_index, h.status, h.created_at,
  CASE WHEN u.deleted THEN '' ELSE COALESCE(u.content, h.user_input) END AS user_input,
  CASE WHEN a.deleted THEN NULL ELSE COALESCE(a.content, h.assistant_reply) END AS assistant_reply,
  COALESCE(u.deleted, false) AS user_deleted, COALESCE(a.deleted, false) AS assistant_deleted,
  COALESCE(u.version, 0) AS user_edit_version, COALESCE(a.version, 0) AS assistant_edit_version
FROM experience.chat_history h
LEFT JOIN experience.chat_message_overrides u ON u.session_id = h.session_id AND u.message_id = h.id AND u.role = 'user'
LEFT JOIN experience.chat_message_overrides a ON a.session_id = h.session_id AND a.message_id = h.id AND a.role = 'assistant';
SQL
    originals
    echo "CREATE TRIGGER stats AFTER INSERT OR UPDATE ON experience.chat_history FOR EACH ROW EXECUTE FUNCTION experience.tf_refresh_chat_session_stats_from_history();"
  } | run "$1" >/dev/null
}

baseline main
actual="$(run main -At -c "SELECT md5(pg_get_functiondef('experience.tf_refresh_chat_session_stats_from_history()'::regprocedure)) || ' ' || md5(pg_get_functiondef('experience.change_chat_message(uuid,uuid,uuid,text,text,integer,text)'::regprocedure))")"
[[ "$actual" == "ae58d61c1a22238976ac7486352bd6aa 7324253861b700611ecf62a077300d57" ]] || { echo "FAIL: 底座函数与生产（2026-12-30）不一致：$actual"; exit 1; }

run main >/dev/null <<'SQL'
INSERT INTO app_core.advanced_card_drafts VALUES ('00000000-0000-4000-8000-00000000000c');
INSERT INTO experience.chat_sessions (id, user_id, character_id) VALUES
 ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000c'),
 ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-00000000000d');
INSERT INTO experience.chat_history (session_id, turn_index, user_input, assistant_reply) VALUES
 ('00000000-0000-4000-8000-000000000001', 1, '出发', E'<!--<think>先想一下 `<span class="a">`</think>-->\n<div class="story">\n<p>雾从海面漫上来。</p></div>');
SQL
run main <"$MIG/20261230_chat_preview_without_markup.sql" >/dev/null
run main <"$MIG/20261230_chat_preview_without_markup.sql" >/dev/null

run main <<'SQL'
DO $$
DECLARE
  c record;
  v text;
  v_world uuid := '00000000-0000-4000-8000-000000000001';
  v_plain uuid := '00000000-0000-4000-8000-000000000002';
  v_id uuid;
BEGIN
  SELECT last_message_preview INTO v FROM experience.chat_sessions WHERE id = v_world;
  IF v <> '雾从海面漫上来。' THEN RAISE EXCEPTION '存量没有重算：%', v; END IF;
  FOR c IN SELECT * FROM (VALUES
    ('灯亮了 3 < 5，<3 收到', '灯亮了 3 < 5，<3 收到'),
    ('  **灯**亮了。' || E'\n\n' || '她回头。', '**灯**亮了。 她回头。'),
    ('<style>.a{color:red}</style><section class="x">灯亮了</section>', '灯亮了'),
    ('<!-- 草稿还没写完', '玩家的话'),
    ('<!--' || repeat('稿', 7000) || '-->正文', '玩家的话'),
    ('<details><summary>面板</summary>行</details>结尾', '面板 行 结尾'),
    ('', '玩家的话')
  ) AS t(reply, want) LOOP
    DELETE FROM experience.chat_history WHERE session_id = v_plain;
    INSERT INTO experience.chat_history (session_id, turn_index, user_input, assistant_reply) VALUES (v_plain, 1, '玩家的话', c.reply) RETURNING id INTO v_id;
    SELECT last_message_preview INTO v FROM experience.chat_sessions WHERE id = v_plain;
    IF v IS DISTINCT FROM c.want THEN RAISE EXCEPTION '预览不对：% → %', left(c.reply, 40), v; END IF;
  END LOOP;
  PERFORM experience.change_chat_message('00000000-0000-4000-8000-00000000000a', v_plain, v_id, 'assistant', 'edit', 0, '<!--稿--><p>改过的正文</p>');
  SELECT last_message_preview INTO v FROM experience.chat_sessions WHERE id = v_plain;
  IF btrim(v) <> '改过的正文' THEN RAISE EXCEPTION '改回复后的预览不对：%', v; END IF;
  RAISE NOTICE 'ok: 新回复、改回复、存量都只剩看得见的字';
END $$;
DO $$ DECLARE t timestamptz := clock_timestamp(); BEGIN
  PERFORM experience.chat_preview_text(repeat('<div class="a"><p>一段正文', 2000)) FROM generate_series(1, 100);
  IF clock_timestamp() - t > interval '2 seconds' THEN RAISE EXCEPTION '太慢：%', clock_timestamp() - t; END IF;
  RAISE NOTICE 'ok: 100 次长回复用时 %', clock_timestamp() - t;
END $$;
SQL

baseline drift
run drift -c "DO \$\$ BEGIN EXECUTE replace(pg_get_functiondef('experience.change_chat_message(uuid,uuid,uuid,text,text,integer,text)'::regprocedure),'THEN assistant_reply ELSE user_input END,''','THEN assistant_reply  ELSE user_input END,'''); END \$\$" >/dev/null
if run drift <"$MIG/20261230_chat_preview_without_markup.sql" >/dev/null 2>&1; then echo "FAIL: 原文漂移时应拒绝"; exit 1; fi
[[ "$(run drift -At -c "SELECT to_regprocedure('experience.chat_preview_text(text)') IS NULL")" == t ]] || { echo "FAIL: 漂移后留下半成品"; exit 1; }
echo "PASS: chat preview migration"
