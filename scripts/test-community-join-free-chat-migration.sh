#!/usr/bin/env bash
# 20261202_community_join_free_chat.sql + _cleanup.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data or real Telegram calls.
# Builds the 2026-12-02 production shape of the community reward tables (columns / constraints read from prod
# information_schema), applies the migration twice and checks every grant path, the extend-from rule, the
# reward-kind constraint, a two-session race on one user, grants, and the cleanup guard / idempotency.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-community-free-chat-${RANDOM}-$$"
task_temp="$(mktemp -d)"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; rm -rf "$task_temp"; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
task_psql=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${task_psql[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA app_core; CREATE SCHEMA features;
CREATE TABLE app_core.users (id uuid PRIMARY KEY);
CREATE TABLE app_core.runtime_config (
  key text PRIMARY KEY, value jsonb, description text, version integer DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP, text_value text
);
CREATE TABLE features.community_update_receipts (
  update_id bigint PRIMARY KEY, community_chat_id text NOT NULL, telegram_user_id text NOT NULL,
  old_status text NOT NULL, new_status text NOT NULL, occurred_at timestamptz NOT NULL,
  eligible boolean NOT NULL DEFAULT false, result text NOT NULL, processed_at timestamptz,
  attempt_count integer NOT NULL DEFAULT 0, received_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE features.community_reward_exclusions (
  community_chat_id text NOT NULL, telegram_user_id text NOT NULL,
  reason text NOT NULL DEFAULT 'preexisting_member', captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (community_chat_id, telegram_user_id)
);
CREATE TABLE features.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY, scope text NOT NULL, category text NOT NULL,
  title text NOT NULL, body text NOT NULL, user_id uuid, sort_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false, published_at timestamptz, created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz, kind text, business_key text, action_path text, metadata jsonb
);
CREATE TABLE features.community_reward_claims (
  id uuid NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_core.users(id),
  community_chat_id text NOT NULL, telegram_user_id text NOT NULL,
  reward_credits integer NOT NULL CHECK (reward_credits > 0),
  telegram_update_id bigint UNIQUE REFERENCES features.community_update_receipts(update_id),
  wallet_ledger_id uuid, notification_id uuid, granted_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, community_chat_id)
);
-- 旧发星尘入口的替身（同签名），清理迁移要删它
CREATE FUNCTION features.grant_community_join_reward(uuid, text, text, integer, bigint)
RETURNS TABLE(status text, credits integer, granted_at timestamptz) LANGUAGE sql AS
$$ SELECT 'disabled'::text, 0, NULL::timestamptz $$;

INSERT INTO app_core.runtime_config(key, value) VALUES
  ('miniapp_official_community_enabled', 'true'),
  ('miniapp_official_community_chat_id', '"-100"'),
  ('miniapp_official_community_reward_credits', '500'),
  ('miniapp_official_community_reward_started_at', '"2026-09-03T08:11:57.147Z"');
-- 用户：legacy 领过 500 星尘；a webhook 新人；b 体验已过；c 活动前老成员；d 未排除却手动验证；e 竞态
INSERT INTO app_core.users(id) VALUES
  ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-0000000000a1'),
  ('00000000-0000-0000-0000-0000000000b1'), ('00000000-0000-0000-0000-0000000000c1'),
  ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000e1'),
  ('00000000-0000-0000-0000-0000000000f1');
INSERT INTO features.community_reward_claims(user_id, community_chat_id, telegram_user_id, reward_credits)
VALUES ('00000000-0000-0000-0000-00000000000a', '-100', '900', 500);
INSERT INTO features.community_update_receipts(update_id, community_chat_id, telegram_user_id, old_status, new_status, occurred_at, eligible, result) VALUES
  (1, '-100', '1001', 'left', 'member', now(), true, 'eligible'),
  (2, '-100', '1002', 'left', 'member', now(), true, 'eligible'),
  (3, '-100', '1006', 'left', 'member', now(), true, 'eligible'),
  (4, '-100', '1007', 'left', 'member', '2026-09-01', true, 'eligible'),
  (5, '-100', '1003', 'left', 'member', now(), true, 'eligible'),
  (6, '-100', '900', 'left', 'member', now(), true, 'eligible');
INSERT INTO features.community_reward_exclusions(community_chat_id, telegram_user_id) VALUES ('-100', '1003');
SQL

echo "apply migration (twice)"
"${task_psql[@]}" <"$mig/20261202_community_join_free_chat.sql" >/dev/null
"${task_psql[@]}" <"$mig/20261202_community_join_free_chat.sql" >/dev/null

echo "race: two sessions grant the same user"
race_sql="SELECT status FROM features.grant_community_join_free_chat('00000000-0000-0000-0000-0000000000e1','1006','-100',3,NULL,3)"
docker exec "$task_container" psql -X -q -At -U postgres -v ON_ERROR_STOP=1 \
  -c "BEGIN" -c "$race_sql" -c "SELECT pg_sleep(1.5)" -c "COMMIT" >"$task_temp/race1" 2>&1 &
race_pid=$!
sleep 0.5
race2="$(docker exec "$task_container" psql -X -q -At -U postgres -v ON_ERROR_STOP=1 -c "$race_sql")"
wait "$race_pid"
race1="$(grep -E '^(rewarded|already_rewarded)$' "$task_temp/race1" || true)"
[[ "$race1" == "rewarded" && "$race2" == "already_rewarded" ]] || { echo "race failed: $race1 / $race2"; exit 1; }

"${task_psql[@]}" <<'SQL'
DO $t$
DECLARE r record; n integer; v_before timestamptz := now();
BEGIN
  -- 体验中领奖：起点顺延到体验结束，结束 = 起点 + 72h，星尘 0，通知写好
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000a1', '1001', '-100', 3, now() + interval '36 hours', 1);
  ASSERT r.status = 'rewarded', 'a1 rewarded';
  ASSERT r.starts_at = now() + interval '36 hours', 'a1 starts after trial';
  ASSERT r.ends_at = r.starts_at + interval '72 hours', 'a1 ends +72h';
  SELECT count(*) INTO n FROM features.community_reward_claims c
    WHERE c.user_id = '00000000-0000-0000-0000-0000000000a1' AND c.reward_credits = 0
      AND c.free_chat_ends_at = r.ends_at AND c.notification_id IS NOT NULL AND c.telegram_update_id = 1;
  ASSERT n = 1, 'a1 claim row';
  SELECT count(*) INTO n FROM features.notifications
    WHERE user_id = '00000000-0000-0000-0000-0000000000a1' AND title = '3 天免费畅聊已到账'
      AND body = '欢迎加入秘境大家庭！免费畅聊已延长到 '
        || to_char(r.ends_at AT TIME ZONE 'Asia/Shanghai', 'FMMM"月"FMDD"日" HH24:MI') || '。'
      AND body !~ '月0' AND is_published;
  ASSERT n = 1, 'a1 notification';
  -- 重复领：already_rewarded，原起止
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000a1', '1001', '-100', 5, NULL, 1);
  ASSERT r.status = 'already_rewarded' AND r.ends_at - r.starts_at = interval '72 hours', 'a1 repeat';
  -- 起点在过去：从现在算
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000b1', '1002', '-100', 2, now() - interval '5 hours', 2);
  ASSERT r.status = 'rewarded' AND r.starts_at = now() AND r.ends_at = now() + interval '48 hours', 'b1 from now';
  -- 领过 500 星尘的老用户：不再发
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-00000000000a', '900', '-100', 3, NULL, 6);
  ASSERT r.status = 'already_rewarded' AND r.starts_at IS NULL AND r.ends_at IS NULL, 'legacy credits claim';
  -- 活动前老成员：webhook 不发，手动验证发
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000c1', '1003', '-100', 3, NULL, 5);
  ASSERT r.status = 'ineligible', 'excluded via webhook';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000c1', '1003', '-100', 3, NULL, NULL);
  ASSERT r.status = 'rewarded', 'existing member manual';
  -- 未排除却手动验证、收据不是本人、收据早于活动开始、错群
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000d1', '1004', '-100', 3, NULL, NULL);
  ASSERT r.status = 'ineligible', 'manual not excluded';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000d1', '1004', '-100', 3, NULL, 2);
  ASSERT r.status = 'ineligible', 'receipt of another user';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000f1', '1007', '-100', 3, NULL, 4);
  ASSERT r.status = 'ineligible', 'receipt before start';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000d1', '1004', '-200', 3, NULL, NULL);
  ASSERT r.status = 'ineligible', 'wrong chat';
  -- 非法输入
  BEGIN PERFORM features.grant_community_join_free_chat('00000000-0000-0000-0000-0000000000d1','1004','-100',0,NULL,NULL);
    ASSERT false, 'days 0 accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM features.grant_community_join_free_chat('00000000-0000-0000-0000-0000000000d1','1004','-100',32,NULL,NULL);
    ASSERT false, 'days 32 accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN PERFORM features.grant_community_join_free_chat('00000000-0000-0000-0000-0000000000d1','1004','-100',3,now() + interval '63 days',NULL);
    ASSERT false, 'far extend accepted'; EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  -- 奖励形态约束
  BEGIN INSERT INTO features.community_reward_claims(user_id, community_chat_id, telegram_user_id, reward_credits)
    VALUES ('00000000-0000-0000-0000-0000000000d1', '-300', '1004', 0);
    ASSERT false, 'zero credits without free chat'; EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN INSERT INTO features.community_reward_claims(user_id, community_chat_id, telegram_user_id, reward_credits, free_chat_starts_at, free_chat_ends_at)
    VALUES ('00000000-0000-0000-0000-0000000000d1', '-300', '1004', 500, now(), now() + interval '1 day');
    ASSERT false, 'credits and free chat'; EXCEPTION WHEN check_violation THEN NULL; END;
  -- 关闭
  UPDATE app_core.runtime_config SET value = 'false' WHERE key = 'miniapp_official_community_enabled';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000d1', '1004', '-100', 3, NULL, NULL);
  ASSERT r.status = 'disabled', 'disabled';
  UPDATE app_core.runtime_config SET value = 'true' WHERE key = 'miniapp_official_community_enabled';
  -- 不依赖星尘配置
  DELETE FROM app_core.runtime_config WHERE key = 'miniapp_official_community_reward_credits';
  SELECT * INTO r FROM features.grant_community_join_free_chat(
    '00000000-0000-0000-0000-0000000000e1', '1006', '-100', 3, NULL, 3);
  ASSERT r.status = 'already_rewarded', 'works without credits config';
  INSERT INTO app_core.runtime_config(key, value) VALUES ('miniapp_official_community_reward_credits', '500');
  -- 权限
  ASSERT has_function_privilege('service_role', 'features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint)', 'EXECUTE'), 'service_role execute';
  ASSERT NOT has_function_privilege('anon', 'features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint)', 'EXECUTE'), 'anon no execute';
  ASSERT NOT has_function_privilege('authenticated', 'features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint)', 'EXECUTE'), 'authenticated no execute';
  -- 没有 billing schema 也能跑：不写钱包
  ASSERT to_regnamespace('billing') IS NULL, 'no billing touched';
END $t$;
SQL

echo "cleanup guard: refuses while something references the old function"
"${task_psql[@]}" -c "CREATE FUNCTION features.legacy_caller() RETURNS void LANGUAGE sql AS \$\$ SELECT 1 FROM features.grant_community_join_reward(NULL,NULL,NULL,NULL,NULL) \$\$;" >/dev/null
if "${task_psql[@]}" <"$mig/20261202_community_join_free_chat_cleanup.sql" >/dev/null 2>&1; then echo "cleanup guard did not refuse"; exit 1; fi
"${task_psql[@]}" -c "DROP FUNCTION features.legacy_caller();" >/dev/null

echo "cleanup (twice)"
"${task_psql[@]}" <"$mig/20261202_community_join_free_chat_cleanup.sql" >/dev/null
"${task_psql[@]}" <"$mig/20261202_community_join_free_chat_cleanup.sql" >/dev/null
"${task_psql[@]}" <<'SQL'
DO $t$
BEGIN
  ASSERT to_regprocedure('features.grant_community_join_reward(uuid,text,text,integer,bigint)') IS NULL, 'old function dropped';
  ASSERT NOT EXISTS (SELECT 1 FROM app_core.runtime_config WHERE key = 'miniapp_official_community_reward_credits'), 'credits key deleted';
  ASSERT (SELECT count(*) FROM app_core.runtime_config) = 3, 'other keys kept';
  ASSERT (SELECT count(*) FROM features.community_reward_claims WHERE reward_credits = 500) = 1, 'legacy claim kept';
END $t$;
SQL

echo "cleanup guard: refuses without the new function"
"${task_psql[@]}" -c "DROP FUNCTION features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint);" >/dev/null
if "${task_psql[@]}" <"$mig/20261202_community_join_free_chat_cleanup.sql" >/dev/null 2>&1; then echo "cleanup ran without new function"; exit 1; fi

echo "ok"
