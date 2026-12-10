#!/usr/bin/env bash
# 20261210_bio_link_reward.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data or real Telegram calls.
# Base = fixtures/bio_link_reward_baseline.sql (production 2026-12-10 table shapes + pre-migration function text);
# md5 of every function the migration touches must equal production before the migration runs.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-bio-link-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE ROLE first_token_metrics_reader NOLOGIN;
CREATE SCHEMA analytics;
SQL
"${psql_run[@]}" >/dev/null < "$mig/fixtures/bio_link_reward_baseline.sql"
# 生产里 service_role 对各业务 schema 有 USAGE，看板只读角色能进 analytics
"${psql_run[@]}" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA app_core, admin, billing, experience, features, traffic, analytics TO service_role;
GRANT USAGE ON SCHEMA analytics TO first_token_metrics_reader;
GRANT ALL ON ALL TABLES IN SCHEMA app_core, admin, billing, experience, traffic TO service_role;
GRANT ALL ON features.notifications, features.user_marks TO service_role;
GRANT SELECT, INSERT ON features.free_chat_grants TO service_role;
SQL

# 1. 底座函数原文与生产一致（2026-12-10 只读采集）
expected_md5="$(cat <<'EOF'
admin.is_managed_config_key|78bf41b2c56bab100fb86155bc868972
admin.list_invite_records|5f2fdfa53b0c13d2d69d758f38ef635e
admin.validate_invite_reward_rules|e95a1087150140a297c7db9396a66a28
admin.validate_managed_config_value|976db5b138a23f21f2914e3b38f6cd70
billing.grant_bonus_credits|9a26f3d08b5b7cb71caabd8b917035b7
experience.user_total_round|bcb1e6b217ff057cae889fca3c2ec5ac
features.grant_free_chat_manual|19c2984b6dced4f5c0d62aec8114e9cd
features.record_growth_prompt_event|8195768d5e367685e5c7b5fda9c3b3c8
traffic.bind_invite|bb5c8e7f2333108029b963c759da893a
traffic.check_invite_chat_rounds_reward|a7390b96382bac28522ba2448305c24e
traffic.check_invite_first_paid_reward|f5b70c67363b5215d9870dfe282c2830
traffic.ensure_invite_code|0debaba9f7773b10937af6e2ef49c95e
traffic.grant_invite_reward|276779f5cd77c88b73eef96c1c71da72
EOF
)"
actual_md5="$("${psql_run[@]}" -At -F '|' <<'SQL'
SELECT n.nspname || '.' || p.proname, md5(replace(pg_get_functiondef(p.oid), chr(13), ''))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('admin', 'billing', 'experience', 'features', 'traffic')
ORDER BY (n.nspname || '.' || p.proname) COLLATE "C";
SQL
)"
if [[ "$actual_md5" != "$expected_md5" ]]; then
  echo "baseline functions differ from production:" >&2
  diff <(echo "$expected_md5") <(echo "$actual_md5") >&2 || true
  exit 1
fi

# 2. 迁移前的数据：旧形状配置、已按旧规则领过 200 的关系、一笔还没结束的运营延长
"${psql_run[@]}" >/dev/null <<'SQL'
INSERT INTO app_core.users (id, tg_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '1001'),  -- 邀请人 A
  ('b0000000-0000-4000-8000-000000000002', '1002'),  -- 新人 B（新规则）
  ('c0000000-0000-4000-8000-000000000003', '1003'),  -- 新人 C（并发）
  ('d0000000-0000-4000-8000-000000000004', '1004'),  -- 新人 D（并发）
  ('e0000000-0000-4000-8000-000000000005', '1005'),  -- 旧关系新人 E（领过 200）
  ('f0000000-0000-4000-8000-000000000006', '1006');  -- 简介用户 F
INSERT INTO admin.managed_config_keys (config_key) VALUES
  ('miniapp_invite_reward_rules'), ('miniapp_invite_center_config'), ('miniapp_invite_entry_enabled');
INSERT INTO app_core.runtime_config (key, value) VALUES ('miniapp_invite_reward_rules',
  '{"rules":[{"credits":200,"enabled":true,"rule_key":"invitee_chat_rounds","threshold_rounds":3},{"credits":2000,"enabled":true,"rule_key":"invitee_first_paid"}],"total_cap_credits":2200}');
INSERT INTO traffic.invite_codes (user_id, code, center_first_entered_at) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'AB12CD34', now());
INSERT INTO traffic.invite_relations (id, inviter_user_id, invitee_user_id, invite_code) VALUES
  ('10000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000002', 'AB12CD34'),
  ('10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000003', 'AB12CD34'),
  ('10000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000004', 'AB12CD34'),
  ('10000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000005', 'AB12CD34');
INSERT INTO traffic.invite_reward_logs (relation_id, inviter_user_id, rule_key, event_ref, credits) VALUES
  ('10000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-000000000001', 'invitee_chat_rounds', 'e0000000-0000-4000-8000-000000000005', 200);
INSERT INTO experience.user_chat_stats (user_id, total_round) VALUES
  ('b0000000-0000-4000-8000-000000000002', 2),
  ('c0000000-0000-4000-8000-000000000003', 5),
  ('d0000000-0000-4000-8000-000000000004', 5),
  ('e0000000-0000-4000-8000-000000000005', 9);
SQL

# 3. 迁移连跑两遍（第二遍必须是空操作）
"${psql_run[@]}" >/dev/null < "$mig/20261210_bio_link_reward.sql"
"${psql_run[@]}" >/dev/null < "$mig/20261210_bio_link_reward.sql"

"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE
  v_row record;
  v_count integer;
  v_text text;
BEGIN
  -- 旧形状配置（只有 credits）：判定为 skipped，绝不发星尘也不发畅聊
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('c0000000-0000-4000-8000-000000000003');
  IF v_row.status <> 'skipped' THEN RAISE EXCEPTION 'old-shape rules should skip, got %', v_row.status; END IF;
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_chat_rounds', 'c0000000-0000-4000-8000-000000000003', NULL, NULL);
  IF v_row.status <> 'skipped' THEN RAISE EXCEPTION 'old-shape grant should skip, got %', v_row.status; END IF;

  -- 函数定义：bind 不再库内补判；运营查询带 free_chat_hours；弹窗白名单与托管分支都在
  IF position('PERFORM traffic.check_invite_chat_rounds_reward' IN pg_get_functiondef('traffic.bind_invite(uuid,text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'bind_invite still calls the check';
  END IF;
  IF position('''free_chat_hours'', l.free_chat_hours' IN pg_get_functiondef(
       'admin.list_invite_records(text,text,timestamptz,timestamptz,text,integer,integer)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'list_invite_records lacks free_chat_hours';
  END IF;
  IF to_regprocedure('traffic.grant_invite_reward(uuid,text,text)') IS NOT NULL
     OR to_regprocedure('traffic.ensure_invite_code(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'old signatures should be gone';
  END IF;
  IF (SELECT count(*) FROM regexp_matches(pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure),
       'WHEN ''bio_link_config'' THEN', 'g')) <> 1 THEN
    RAISE EXCEPTION 'managed validator should have exactly one bio_link_config branch';
  END IF;
END
$t$;

-- 配置换成新形状
UPDATE app_core.runtime_config SET value =
  '{"rules":[{"rule_key":"invitee_chat_rounds","enabled":true,"threshold_rounds":3,"free_chat_days":1},{"rule_key":"invitee_first_paid","enabled":true,"free_chat_days":3}]}'
WHERE key = 'miniapp_invite_reward_rules';
SQL

# 4. 拉新：门槛、发放、顺延、消息、去重、旧关系
"${psql_run[@]}" <<'SQL'
SET ROLE service_role;
DO $t$
DECLARE
  v_row record;
  v_grant record;
  v_first record;
  v_ref text;
BEGIN
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('b0000000-0000-4000-8000-000000000002');
  IF v_row.status <> 'below_threshold' OR v_row.total_round <> 2 OR v_row.threshold_rounds <> 3 THEN
    RAISE EXCEPTION 'B at 2 rounds should be below_threshold, got % %/%', v_row.status, v_row.total_round, v_row.threshold_rounds;
  END IF;
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_chat_rounds', 'b0000000-0000-4000-8000-000000000002', NULL, NULL);
  IF v_row.status <> 'below_threshold' THEN RAISE EXCEPTION 'grant must re-check, got %', v_row.status; END IF;

  -- 旧规则领过 200 的关系：不再发畅聊
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('e0000000-0000-4000-8000-000000000005');
  IF v_row.status <> 'duplicated' THEN RAISE EXCEPTION 'old 200 relation should be duplicated, got %', v_row.status; END IF;
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_chat_rounds', 'e0000000-0000-4000-8000-000000000005', NULL, NULL);
  IF v_row.status <> 'duplicated' THEN RAISE EXCEPTION 'old 200 grant should be duplicated, got %', v_row.status; END IF;

  -- 没有关系
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('f0000000-0000-4000-8000-000000000006');
  IF v_row.status <> 'no_relation' THEN RAISE EXCEPTION 'F has no relation, got %', v_row.status; END IF;
END
$t$;
RESET ROLE;
UPDATE experience.user_chat_stats SET total_round = 3 WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
SET ROLE service_role;
DO $t$
DECLARE
  v_row record;
  v_grant record;
  v_paid record;
  v_extend timestamptz := now() + interval '5 hours';
BEGIN
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('b0000000-0000-4000-8000-000000000002');
  IF v_row.status <> 'eligible' OR v_row.free_chat_days <> 1
     OR v_row.inviter_user_id <> 'a0000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'B at 3 rounds should be eligible for 1 day, got % %', v_row.status, v_row.free_chat_days;
  END IF;
  -- 顺延起点：后端算出邀请人畅聊开到 5 小时后
  SELECT * INTO v_grant FROM traffic.grant_invite_reward('invitee_chat_rounds', 'b0000000-0000-4000-8000-000000000002', NULL, v_extend);
  IF v_grant.status <> 'granted' OR v_grant.free_chat_hours <> 24
     OR v_grant.starts_at <> v_extend OR v_grant.ends_at <> v_extend + interval '24 hours' THEN
    RAISE EXCEPTION 'grant wrong: % % % %', v_grant.status, v_grant.free_chat_hours, v_grant.starts_at, v_grant.ends_at;
  END IF;
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_chat_rounds', 'b0000000-0000-4000-8000-000000000002', NULL, NULL);
  IF v_row.status <> 'duplicated' THEN RAISE EXCEPTION 'second grant should be duplicated, got %', v_row.status; END IF;
  SELECT * INTO v_row FROM traffic.check_invite_chat_rounds_reward('b0000000-0000-4000-8000-000000000002');
  IF v_row.status <> 'duplicated' THEN RAISE EXCEPTION 'check after grant should be duplicated, got %', v_row.status; END IF;
END
$t$;
RESET ROLE;

DO $t$
DECLARE
  v_log record;
  v_grant record;
  v_note record;
BEGIN
  SELECT * INTO v_log FROM traffic.invite_reward_logs
  WHERE relation_id = '10000000-0000-4000-8000-000000000002' AND rule_key = 'invitee_chat_rounds';
  IF v_log.credits <> 0 OR v_log.free_chat_hours <> 24 OR v_log.event_ref <> 'b0000000-0000-4000-8000-000000000002' THEN
    RAISE EXCEPTION 'log row wrong: % % %', v_log.credits, v_log.free_chat_hours, v_log.event_ref;
  END IF;
  SELECT * INTO v_grant FROM features.free_chat_grants WHERE reason = 'invite_reward:' || v_log.id;
  IF v_grant.user_id <> 'a0000000-0000-4000-8000-000000000001' OR v_grant.operator <> 'invite' OR v_grant.hours <> 24 THEN
    RAISE EXCEPTION 'free chat grant wrong';
  END IF;
  SELECT * INTO v_note FROM features.notifications WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF v_note.title <> '免费畅聊 +1 天' OR position('有新人通过你的链接进来了' IN v_note.body) = 0 OR NOT v_note.is_published THEN
    RAISE EXCEPTION 'notification wrong: % / %', v_note.title, v_note.body;
  END IF;
  IF (SELECT count(*) FROM billing.wallet_ledger) <> 0 THEN
    RAISE EXCEPTION 'invite rewards must not touch the wallet any more';
  END IF;
  -- 台账：星尘与畅聊二选一
  BEGIN
    INSERT INTO traffic.invite_reward_logs (relation_id, inviter_user_id, rule_key, event_ref, credits)
    VALUES ('10000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000001', 'x', 'y', 0);
    RAISE EXCEPTION 'zero-credit row without hours should be rejected';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$t$;
SQL

# 5. 首付：订单校验、首笔认定、接在上一笔畅聊之后
"${psql_run[@]}" <<'SQL'
INSERT INTO billing.payment_orders (id, user_id, status, payment_type, amount_cents, credits_amount, credits_added, expires_at)
VALUES ('ord-b-1', 'b0000000-0000-4000-8000-000000000002', 'completed', 'alipay', 1000, 1000, true, now() + interval '1 hour'),
       ('ord-b-2', 'b0000000-0000-4000-8000-000000000002', 'pending', 'alipay', 1000, 1000, false, now() + interval '1 hour');
SET ROLE service_role;
DO $t$
DECLARE
  v_row record;
  v_prev timestamptz;
BEGIN
  SELECT * INTO v_row FROM traffic.check_invite_first_paid_reward('b0000000-0000-4000-8000-000000000002', 'ord-b-2');
  IF v_row.status <> 'not_settled' THEN RAISE EXCEPTION 'pending order should be not_settled, got %', v_row.status; END IF;
  SELECT * INTO v_row FROM traffic.check_invite_first_paid_reward('b0000000-0000-4000-8000-000000000002', 'ord-b-1');
  IF v_row.status <> 'eligible' OR v_row.free_chat_days <> 3 THEN
    RAISE EXCEPTION 'first paid should be eligible for 3 days, got % %', v_row.status, v_row.free_chat_days;
  END IF;
  BEGIN
    PERFORM * FROM traffic.grant_invite_reward('invitee_first_paid', 'b0000000-0000-4000-8000-000000000002', '', NULL);
    RAISE EXCEPTION 'first paid without order id should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- 不传起点：仍接在已有那笔畅聊之后（库里取未结束 grant 的最大结束时间）
  SELECT max(ends_at) INTO v_prev FROM features.free_chat_grants WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_first_paid', 'b0000000-0000-4000-8000-000000000002', 'ord-b-1', NULL);
  IF v_row.status <> 'granted' OR v_row.free_chat_hours <> 72 OR v_row.starts_at <> v_prev THEN
    RAISE EXCEPTION 'first paid grant wrong: % % % (prev %)', v_row.status, v_row.free_chat_hours, v_row.starts_at, v_prev;
  END IF;
  SELECT * INTO v_row FROM traffic.grant_invite_reward('invitee_first_paid', 'b0000000-0000-4000-8000-000000000002', 'ord-b-1', NULL);
  IF v_row.status <> 'duplicated' THEN RAISE EXCEPTION 'second first-paid should be duplicated, got %', v_row.status; END IF;
END
$t$;
RESET ROLE;
DO $t$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM features.notifications WHERE title = '免费畅聊 +3 天' AND position('你带来的新人充值了' IN body) > 0) THEN
    RAISE EXCEPTION 'first paid notification missing';
  END IF;
END
$t$;
-- 第二笔已结算订单：不再是首付
UPDATE billing.payment_orders SET status = 'completed', credits_added = true WHERE id = 'ord-b-2';
SET ROLE service_role;
DO $t$
DECLARE v_row record;
BEGIN
  SELECT * INTO v_row FROM traffic.check_invite_first_paid_reward('b0000000-0000-4000-8000-000000000002', 'ord-b-2');
  IF v_row.status <> 'not_first_paid' THEN RAISE EXCEPTION 'second order should be not_first_paid, got %', v_row.status; END IF;
END
$t$;
RESET ROLE;
SQL

# 6. 同一邀请人两笔畅聊并发：A 会话发 C 后停 2 秒不提交，B 会话同时发 D，必须排在 C 之后、不重叠
docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL' &
SET ROLE service_role;
BEGIN;
SELECT * FROM traffic.grant_invite_reward('invitee_chat_rounds', 'c0000000-0000-4000-8000-000000000003', NULL, NULL);
SELECT pg_sleep(2);
COMMIT;
SQL
task_a=$!
sleep 0.7
"${psql_run[@]}" >/dev/null <<'SQL'
SET ROLE service_role;
SELECT * FROM traffic.grant_invite_reward('invitee_chat_rounds', 'd0000000-0000-4000-8000-000000000004', NULL, NULL);
SQL
wait "$task_a"
"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE v_overlaps integer; v_rows integer;
BEGIN
  SELECT count(*) INTO v_rows FROM features.free_chat_grants WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF v_rows <> 4 THEN RAISE EXCEPTION 'expected 4 grants for A, got %', v_rows; END IF;
  SELECT count(*) INTO v_overlaps
  FROM features.free_chat_grants g1 JOIN features.free_chat_grants g2
    ON g1.user_id = g2.user_id AND g1.id < g2.id
   AND g1.starts_at < g2.ends_at AND g2.starts_at < g1.ends_at
  WHERE g1.user_id = 'a0000000-0000-4000-8000-000000000001';
  IF v_overlaps <> 0 THEN RAISE EXCEPTION 'concurrent grants overlap (% pairs)', v_overlaps; END IF;
END
$t$;
SQL

# 7. 简介每日奖励：首发、重复、越界日期、两会话同时领
"${psql_run[@]}" <<'SQL'
SET ROLE service_role;
DO $t$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_row record;
BEGIN
  SELECT * INTO v_row FROM billing.grant_bio_link_reward('f0000000-0000-4000-8000-000000000006', v_today, 16);
  IF v_row.status <> 'granted' OR v_row.credits <> 16 OR v_row.ledger_id IS NULL THEN
    RAISE EXCEPTION 'first bio reward wrong: % %', v_row.status, v_row.credits;
  END IF;
  SELECT * INTO v_row FROM billing.grant_bio_link_reward('f0000000-0000-4000-8000-000000000006', v_today, 16);
  IF v_row.status <> 'duplicated' OR v_row.credits <> 0 THEN RAISE EXCEPTION 'same-day bio reward should be duplicated'; END IF;
  BEGIN
    PERFORM * FROM billing.grant_bio_link_reward('f0000000-0000-4000-8000-000000000006', v_today - 2, 16);
    RAISE EXCEPTION 'old date should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM billing.grant_bio_link_reward('f0000000-0000-4000-8000-000000000006', v_today - 1, 0);
    RAISE EXCEPTION 'zero credits should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- 昨天（零点附近的时钟差）可发一次
  SELECT * INTO v_row FROM billing.grant_bio_link_reward('f0000000-0000-4000-8000-000000000006', v_today - 1, 16);
  IF v_row.status <> 'granted' THEN RAISE EXCEPTION 'yesterday should be grantable once'; END IF;
END
$t$;
RESET ROLE;
DO $t$
DECLARE v_wallet record; v_ledger record; v_reward record;
BEGIN
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = 'f0000000-0000-4000-8000-000000000006';
  IF v_wallet.main_credits <> 32 OR v_wallet.bonus_credits <> 0 THEN
    RAISE EXCEPTION 'wallet should be +32 main, got % / %', v_wallet.main_credits, v_wallet.bonus_credits;
  END IF;
  SELECT * INTO v_reward FROM billing.bio_link_rewards
  WHERE user_id = 'f0000000-0000-4000-8000-000000000006' ORDER BY reward_date DESC LIMIT 1;
  SELECT * INTO v_ledger FROM billing.wallet_ledger WHERE id = v_reward.reward_ledger_id;
  IF v_ledger.entry_type <> 'bio_link_reward' OR v_ledger.reference_type <> 'bio_link_reward'
     OR v_ledger.reference_id <> v_reward.id::text OR v_ledger.amount <> 16 THEN
    RAISE EXCEPTION 'ledger row wrong';
  END IF;
  IF EXISTS (SELECT 1 FROM billing.bio_link_rewards WHERE reward_ledger_id IS NULL) THEN
    RAISE EXCEPTION 'every reward row must point at its ledger row';
  END IF;
END
$t$;
SQL

docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL' &
SET ROLE service_role;
BEGIN;
SELECT * FROM billing.grant_bio_link_reward('a0000000-0000-4000-8000-000000000001', (now() AT TIME ZONE 'Asia/Shanghai')::date, 16);
SELECT pg_sleep(2);
COMMIT;
SQL
task_a=$!
sleep 0.7
race_out="$("${psql_run[@]}" -At <<'SQL'
SET ROLE service_role;
SELECT status FROM billing.grant_bio_link_reward('a0000000-0000-4000-8000-000000000001', (now() AT TIME ZONE 'Asia/Shanghai')::date, 16);
SQL
)"
wait "$task_a"
if [[ "$race_out" != 'duplicated' ]]; then
  echo "concurrent same-day bio reward should be duplicated, got: $race_out" >&2
  exit 1
fi

# 8. 邀请码：简介检测不记首次进入；默认参数保持原行为
"${psql_run[@]}" <<'SQL'
SET ROLE service_role;
DO $t$
DECLARE v_row record; v_entered timestamptz;
BEGIN
  SELECT * INTO v_row FROM traffic.ensure_invite_code('f0000000-0000-4000-8000-000000000006', false);
  IF v_row.first_visit OR v_row.code !~ '^[0-9A-F]{8}$' THEN RAISE EXCEPTION 'no-mark ensure wrong'; END IF;
  SELECT center_first_entered_at INTO v_entered FROM traffic.invite_codes WHERE user_id = 'f0000000-0000-4000-8000-000000000006';
  IF v_entered IS NOT NULL THEN RAISE EXCEPTION 'bio check must not mark the invite center'; END IF;
  SELECT * INTO v_row FROM traffic.ensure_invite_code('f0000000-0000-4000-8000-000000000006', false);
  IF v_row.first_visit THEN RAISE EXCEPTION 'repeat no-mark should not mark'; END IF;
  SELECT * INTO v_row FROM traffic.ensure_invite_code(p_user_id => 'f0000000-0000-4000-8000-000000000006');
  IF NOT v_row.first_visit THEN RAISE EXCEPTION 'default call should mark first visit'; END IF;
  SELECT * INTO v_row FROM traffic.ensure_invite_code(p_user_id => 'f0000000-0000-4000-8000-000000000006');
  IF v_row.first_visit THEN RAISE EXCEPTION 'second default call should not be first visit'; END IF;
  SELECT * INTO v_row FROM traffic.ensure_invite_code(p_user_id => 'e0000000-0000-4000-8000-000000000005');
  IF NOT v_row.first_visit THEN RAISE EXCEPTION 'brand-new default call should be first visit'; END IF;
END
$t$;

-- 9. 增长弹窗白名单
DO $t$
DECLARE v_result jsonb;
BEGIN
  v_result := features.record_growth_prompt_event('f0000000-0000-4000-8000-000000000006', 'bio_link', 'shown', 2, 86400);
  IF NOT (v_result ->> 'recorded')::boolean THEN RAISE EXCEPTION 'bio_link shown should record'; END IF;
  v_result := features.record_growth_prompt_event('f0000000-0000-4000-8000-000000000006', 'bio_link', 'shown', 2, 86400);
  IF (v_result ->> 'recorded')::boolean THEN RAISE EXCEPTION 'interval should block the second show'; END IF;
  BEGIN
    PERFORM features.record_growth_prompt_event('f0000000-0000-4000-8000-000000000006', 'other', 'shown', 2, 0);
    RAISE EXCEPTION 'unknown prompt should be rejected';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'invalid growth prompt event' THEN RAISE; END IF;
  END;
END
$t$;
RESET ROLE;

-- 10. 托管配置校验
DO $t$
DECLARE
  v_ok jsonb := '{"enabled":true,"daily_credits":16,"monthly_credits":500,"intro_text":"秘境AI  ——免费高质量的无限制成人AI聊天平台","prompt":{"enabled":true,"min_account_age_days":7,"max_shows":2,"min_interval_hours":24},"tutorial":{"ios":["https://example.com/a.png"],"android":[]}}';
  v_bad jsonb[];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value('bio_link_config', v_ok, NULL);
  v_bad := ARRAY[
    '{}'::jsonb,
    v_ok - 'tutorial',
    v_ok || '{"extra":1}',
    jsonb_set(v_ok, '{daily_credits}', '0'),
    jsonb_set(v_ok, '{daily_credits}', '16.5'),
    jsonb_set(v_ok, '{daily_credits}', '"16"'),
    jsonb_set(v_ok, '{intro_text}', '""'),
    jsonb_set(v_ok, '{prompt,max_shows}', '11'),
    jsonb_set(v_ok, '{prompt,min_interval_hours}', '721'),
    jsonb_set(v_ok, '{prompt,min_account_age_days}', '366'),
    jsonb_set(v_ok, '{tutorial,ios}', '["http://x.png"]'),
    jsonb_set(v_ok, '{tutorial,android}', '"x"')
  ];
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('bio_link_config', v_item, NULL);
      RAISE EXCEPTION 'bad bio_link_config accepted: %', v_item;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    PERFORM admin.validate_managed_config_value('bio_link_config', v_ok, 'text');
    RAISE EXCEPTION 'text value accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;

  PERFORM admin.validate_managed_config_value('miniapp_invite_reward_rules',
    '{"rules":[{"rule_key":"invitee_chat_rounds","enabled":true,"threshold_rounds":3,"free_chat_days":1},{"rule_key":"invitee_first_paid","enabled":false,"free_chat_days":3}]}', NULL);
  v_bad := ARRAY[
    '{"rules":[{"credits":200,"enabled":true,"rule_key":"invitee_chat_rounds","threshold_rounds":3}],"total_cap_credits":2200}'::jsonb,
    '{"rules":[{"rule_key":"invitee_chat_rounds","enabled":true,"free_chat_days":0}]}',
    '{"rules":[{"rule_key":"invitee_chat_rounds","enabled":true,"free_chat_days":31}]}',
    '{"rules":[{"rule_key":"invitee_registered","enabled":true,"free_chat_days":1}]}',
    '{"rules":[{"rule_key":"invitee_first_paid","enabled":true,"free_chat_days":3,"threshold_rounds":3}]}',
    '{"rules":[{"rule_key":"invitee_first_paid","enabled":true,"free_chat_days":3},{"rule_key":"invitee_first_paid","enabled":true,"free_chat_days":3}]}',
    '{"rules":[]}'
  ];
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('miniapp_invite_reward_rules', v_item, NULL);
      RAISE EXCEPTION 'bad invite rules accepted: %', v_item;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  -- 旁边的分支仍可用
  PERFORM admin.validate_managed_config_value('miniapp_invite_entry_enabled', 'true', NULL);
END
$t$;

-- 11. 权限与视图
DO $t$
BEGIN
  IF has_function_privilege('anon', 'billing.grant_bio_link_reward(uuid,date,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'traffic.grant_invite_reward(text,uuid,text,timestamptz)', 'EXECUTE')
     OR has_table_privilege('anon', 'billing.bio_link_rewards', 'SELECT')
     OR has_table_privilege('service_role', 'billing.bio_link_rewards', 'INSERT') THEN
    RAISE EXCEPTION 'privileges too wide';
  END IF;
  IF NOT has_function_privilege('service_role', 'traffic.ensure_invite_code(uuid,boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'traffic.check_invite_first_paid_reward(uuid,text)', 'EXECUTE')
     OR NOT has_table_privilege('first_token_metrics_reader', 'analytics.bio_link_daily', 'SELECT') THEN
    RAISE EXCEPTION 'privileges too narrow';
  END IF;
  IF (SELECT sum(linked_users) FROM analytics.bio_link_daily) <> 3
     OR (SELECT sum(chat_round_rewards) FROM analytics.bio_link_daily) <> 3
     OR (SELECT sum(first_paid_rewards) FROM analytics.bio_link_daily) <> 1
     OR (SELECT sum(free_chat_days) FROM analytics.bio_link_daily) <> 6 THEN
    RAISE EXCEPTION 'analytics view totals wrong';
  END IF;
END
$t$;
SQL

# 12. 迁移再跑一遍：数据不变
before="$("${psql_run[@]}" -At -c "SELECT (SELECT count(*) FROM billing.bio_link_rewards) || '/' || (SELECT count(*) FROM traffic.invite_reward_logs) || '/' || (SELECT count(*) FROM features.free_chat_grants)")"
"${psql_run[@]}" >/dev/null < "$mig/20261210_bio_link_reward.sql"
after="$("${psql_run[@]}" -At -c "SELECT (SELECT count(*) FROM billing.bio_link_rewards) || '/' || (SELECT count(*) FROM traffic.invite_reward_logs) || '/' || (SELECT count(*) FROM features.free_chat_grants)")"
if [[ "$before" != "$after" ]]; then
  echo "rerun changed data: $before -> $after" >&2
  exit 1
fi

echo "OK: 20261210_bio_link_reward migration verified (base md5 = production, rerun is a no-op)"
