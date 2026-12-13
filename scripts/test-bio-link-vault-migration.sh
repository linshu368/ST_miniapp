#!/usr/bin/env bash
# 20261211_bio_link_vault.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data or real Telegram calls.
# Applies bio_link_reward_baseline.sql + 20261210_bio_link_reward.sql, seeds v1 rows, then verifies 20261211_bio_link_vault.sql.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-bio-link-vault-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE first_token_metrics_reader NOLOGIN;
CREATE SCHEMA analytics;
SQL
"${psql_run[@]}" >/dev/null < "$mig/fixtures/bio_link_reward_baseline.sql"
"${psql_run[@]}" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA app_core, admin, billing, experience, features, traffic, analytics TO service_role;
GRANT USAGE ON SCHEMA analytics TO first_token_metrics_reader;
GRANT ALL ON ALL TABLES IN SCHEMA app_core, admin, billing, experience, traffic TO service_role;
GRANT ALL ON features.notifications, features.user_marks TO service_role;
GRANT SELECT, INSERT ON features.free_chat_grants TO service_role;
SQL
"${psql_run[@]}" >/dev/null < "$mig/20261210_bio_link_reward.sql"

# 1. 迁移前数据：模拟 v1 昨天领过奖的老用户 U1、今天刚领过 v1 的 U5，以及新用户 U2 / U3 / U4（邮箱用户无 tg_id）
"${psql_run[@]}" >/dev/null <<'SQL'
INSERT INTO app_core.users (id, tg_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '1001'),  -- v1 老用户：昨天领过 16
  ('b0000000-0000-4000-8000-000000000002', '1002'),  -- v2 新挂链用户：测试 30->60->90 封顶与领取
  ('c0000000-0000-4000-8000-000000000003', '1003'),  -- 并发领取测试用户
  ('d0000000-0000-4000-8000-000000000004', NULL),    -- 邮箱用户，不能进巡检候选
  ('e0000000-0000-4000-8000-000000000005', '1005');  -- v1 今天刚领过 16，今天不再进巡检、不再重产
SET ROLE service_role;
SELECT * FROM billing.grant_bio_link_reward(
  'a0000000-0000-4000-8000-000000000001',
  ((now() AT TIME ZONE 'Asia/Shanghai')::date - 1),
  16
);
SELECT * FROM billing.grant_bio_link_reward(
  'e0000000-0000-4000-8000-000000000005',
  ((now() AT TIME ZONE 'Asia/Shanghai')::date),
  16
);
RESET ROLE;
UPDATE billing.bio_link_rewards
SET granted_at = now() - interval '1 day'
WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
SQL

# 2. 迁移连跑两遍（幂等）
"${psql_run[@]}" >/dev/null < "$mig/20261211_bio_link_vault.sql"
"${psql_run[@]}" >/dev/null < "$mig/20261211_bio_link_vault.sql"

# 3. 核对历史回填
"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_row record;
  v_state record;
BEGIN
  SELECT * INTO v_row FROM billing.bio_link_rewards WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF v_row.claimed_at IS NULL OR v_row.claimed_at <> v_row.granted_at THEN
    RAISE EXCEPTION 'v1 reward row claimed_at backfill wrong';
  END IF;
  SELECT * INTO v_state FROM features.bio_link_states WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF v_state.status <> 'linked' OR v_state.last_checked_date <> v_today - 1 THEN
    RAISE EXCEPTION 'v1 bio_link_states backfill wrong: % %', v_state.status, v_state.last_checked_date;
  END IF;
END
$t$;
SQL

# 4. 星尘池逻辑：30 -> 60 -> 90 封顶停涨 -> 手动领空 -> 当天不再重涨 -> 汇总与巡检候选
"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_acc record;
  v_claim record;
  v_sum record;
  v_wallet record;
  v_ledger record;
  v_cand_count integer;
BEGIN
  -- 预造 B 的前两天待领行（第 1 天 30、第 2 天 30），绕过日期窗只为模拟跨多天场景
  INSERT INTO billing.bio_link_rewards (user_id, reward_date, credits) VALUES
    ('b0000000-0000-4000-8000-000000000002', v_today - 3, 30),
    ('b0000000-0000-4000-8000-000000000002', v_today - 2, 30);
  INSERT INTO features.bio_link_states (user_id, status, last_checked_date, last_linked_at)
  VALUES ('b0000000-0000-4000-8000-000000000002', 'linked', v_today - 2, now() - interval '2 days');

  -- 巡检候选：A（昨日查、池 0 < 90）和 B（前日查、池 60 < 90）都应入选；D 无 tg_id 不选
  INSERT INTO features.bio_link_states (user_id, status, last_checked_date)
  VALUES ('d0000000-0000-4000-8000-000000000004', 'linked', v_today - 1);
END
$t$;

SET ROLE service_role;
DO $t$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_acc record;
  v_claim record;
  v_sum record;
  v_cands uuid[];
BEGIN
  SELECT array_agg(user_id ORDER BY user_id) INTO v_cands
  FROM features.list_bio_link_scan_candidates(v_today, 90, 100);
  IF v_cands <> ARRAY[
    'a0000000-0000-4000-8000-000000000001'::uuid,
    'b0000000-0000-4000-8000-000000000002'::uuid
  ] THEN
    RAISE EXCEPTION 'scan candidates wrong: %', v_cands;
  END IF;

  -- 第 3 天（昨天）进池 +30 -> 90 满仓
  SELECT * INTO v_acc FROM billing.accrue_bio_link_reward('b0000000-0000-4000-8000-000000000002', v_today - 1, 30, 90);
  IF v_acc.status <> 'accrued' OR v_acc.added_credits <> 30 OR v_acc.pending_credits <> 90 THEN
    RAISE EXCEPTION 'day 3 accrue wrong: % % %', v_acc.status, v_acc.added_credits, v_acc.pending_credits;
  END IF;

  -- 同日重调 -> already_accrued
  SELECT * INTO v_acc FROM billing.accrue_bio_link_reward('b0000000-0000-4000-8000-000000000002', v_today - 1, 30, 90);
  IF v_acc.status <> 'already_accrued' OR v_acc.added_credits <> 0 OR v_acc.pending_credits <> 90 THEN
    RAISE EXCEPTION 'duplicate accrue wrong: % % %', v_acc.status, v_acc.added_credits, v_acc.pending_credits;
  END IF;

  -- 第 4 天（今天）池已满 90 -> capped 不再增长，且巡检候选不再包含 B
  SELECT * INTO v_acc FROM billing.accrue_bio_link_reward('b0000000-0000-4000-8000-000000000002', v_today, 30, 90);
  IF v_acc.status <> 'capped' OR v_acc.added_credits <> 0 OR v_acc.pending_credits <> 90 THEN
    RAISE EXCEPTION 'capped accrue wrong: % % %', v_acc.status, v_acc.added_credits, v_acc.pending_credits;
  END IF;

  SELECT array_agg(user_id ORDER BY user_id) INTO v_cands
  FROM features.list_bio_link_scan_candidates(v_today, 90, 100);
  IF v_cands <> ARRAY['a0000000-0000-4000-8000-000000000001'::uuid] THEN
    RAISE EXCEPTION 'full vault should be skipped from scan, got %', v_cands;
  END IF;

  -- 汇总核对（领取前）
  SELECT * INTO v_sum FROM billing.get_bio_link_vault_summary('b0000000-0000-4000-8000-000000000002', v_today);
  IF v_sum.pending_credits <> 90 OR v_sum.latest_reward_date <> v_today - 1
     OR v_sum.accrued_today OR v_sum.claimed_today OR NOT v_sum.ever_rewarded THEN
    RAISE EXCEPTION 'summary before claim wrong: %', v_sum;
  END IF;

  -- 第 4 天手动领取清空：一次入账 +90（3 天合并一条流水）
  SELECT * INTO v_claim FROM billing.claim_bio_link_rewards('b0000000-0000-4000-8000-000000000002');
  IF v_claim.status <> 'claimed' OR v_claim.claimed_credits <> 90 OR v_claim.claimed_days <> 3 OR v_claim.ledger_id IS NULL THEN
    RAISE EXCEPTION 'claim wrong: %', v_claim;
  END IF;

  -- 再次领取 -> empty
  SELECT * INTO v_claim FROM billing.claim_bio_link_rewards('b0000000-0000-4000-8000-000000000002');
  IF v_claim.status <> 'empty' OR v_claim.claimed_credits <> 0 THEN
    RAISE EXCEPTION 'second claim should be empty, got %', v_claim;
  END IF;

  -- 第 4 天领空后当天再次检测 -> claimed_today，绝不立刻重涨 +30
  SELECT * INTO v_acc FROM billing.accrue_bio_link_reward('b0000000-0000-4000-8000-000000000002', v_today, 30, 90);
  IF v_acc.status <> 'claimed_today' OR v_acc.added_credits <> 0 OR v_acc.pending_credits <> 0 THEN
    RAISE EXCEPTION 'accrue after same-day claim should be claimed_today, got % % %', v_acc.status, v_acc.added_credits, v_acc.pending_credits;
  END IF;

  -- 汇总核对（领取后）
  SELECT * INTO v_sum FROM billing.get_bio_link_vault_summary('b0000000-0000-4000-8000-000000000002', v_today);
  IF v_sum.pending_credits <> 0 OR NOT v_sum.claimed_today THEN
    RAISE EXCEPTION 'summary after claim wrong: %', v_sum;
  END IF;

  -- 第 5 天（明天，容忍窗内）-> 重新开始 +30
  SELECT * INTO v_acc FROM billing.accrue_bio_link_reward('b0000000-0000-4000-8000-000000000002', v_today + 1, 30, 90);
  IF v_acc.status <> 'accrued' OR v_acc.added_credits <> 30 OR v_acc.pending_credits <> 30 THEN
    RAISE EXCEPTION 'next-day accrue after claim wrong: % % %', v_acc.status, v_acc.added_credits, v_acc.pending_credits;
  END IF;

  -- 越界日期与非法参数拒绝
  BEGIN
    PERFORM * FROM billing.accrue_bio_link_reward('a0000000-0000-4000-8000-000000000001', v_today - 2, 30, 90);
    RAISE EXCEPTION 'old date should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  BEGIN
    PERFORM * FROM billing.accrue_bio_link_reward('a0000000-0000-4000-8000-000000000001', v_today, 30, 20);
    RAISE EXCEPTION 'cap < daily should be rejected';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
END
$t$;
RESET ROLE;

-- 核对 B 的钱包和流水：只有 1 条 +90 的 bio_link_reward 流水（明天那 30 未领不入钱包）
DO $t$
DECLARE
  v_wallet record;
  v_ledger_cnt integer;
  v_ledger record;
BEGIN
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  IF v_wallet.main_credits <> 90 OR v_wallet.bonus_credits <> 0 THEN
    RAISE EXCEPTION 'B wallet wrong: % / %', v_wallet.main_credits, v_wallet.bonus_credits;
  END IF;
  SELECT count(*) INTO v_ledger_cnt FROM billing.wallet_ledger WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  IF v_ledger_cnt <> 1 THEN RAISE EXCEPTION 'expected 1 ledger row for B, got %', v_ledger_cnt; END IF;
  SELECT * INTO v_ledger FROM billing.wallet_ledger WHERE user_id = 'b0000000-0000-4000-8000-000000000002';
  IF v_ledger.entry_type <> 'bio_link_reward' OR v_ledger.reference_type <> 'bio_link_claim' OR v_ledger.amount <> 90 THEN
    RAISE EXCEPTION 'B ledger wrong: %', v_ledger;
  END IF;
END
$t$;
SQL

# 5. 双会话并发领取 C 的待领余额（60）：只能有一个成功，另一个返回 empty
"${psql_run[@]}" >/dev/null <<'SQL'
SET ROLE service_role;
INSERT INTO features.bio_link_states (user_id, status, last_checked_date, last_linked_at)
VALUES ('c0000000-0000-4000-8000-000000000003', 'linked', ((now() AT TIME ZONE 'Asia/Shanghai')::date), now());
SELECT * FROM billing.accrue_bio_link_reward('c0000000-0000-4000-8000-000000000003', ((now() AT TIME ZONE 'Asia/Shanghai')::date - 1), 30, 90);
SELECT * FROM billing.accrue_bio_link_reward('c0000000-0000-4000-8000-000000000003', ((now() AT TIME ZONE 'Asia/Shanghai')::date), 30, 90);
RESET ROLE;
SQL

docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL' &
SET ROLE service_role;
BEGIN;
SELECT * FROM billing.claim_bio_link_rewards('c0000000-0000-4000-8000-000000000003');
SELECT pg_sleep(1.5);
COMMIT;
SQL
task_a=$!
sleep 0.5
race_out="$("${psql_run[@]}" -At <<'SQL'
SET ROLE service_role;
SELECT status || '|' || claimed_credits FROM billing.claim_bio_link_rewards('c0000000-0000-4000-8000-000000000003');
SQL
)"
wait "$task_a"
if [[ "$race_out" != 'empty|0.0' ]]; then
  echo "concurrent second claim should be empty|0.0, got: $race_out" >&2
  exit 1
fi

# 6. 配置校验（旧形状无 cap_days 兼容；新形状带 cap_days 1-30 合法；越界/非数字拒绝）、权限与视图
"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE
  v_old jsonb := '{"enabled":true,"daily_credits":16,"monthly_credits":500,"intro_text":"秘境AI","prompt":{"enabled":true,"min_account_age_days":7,"max_shows":2,"min_interval_hours":24},"tutorial":{"ios":[],"android":[]}}';
  v_new jsonb := '{"enabled":true,"daily_credits":30,"cap_days":3,"monthly_credits":900,"intro_text":"秘境AI","prompt":{"enabled":true,"min_account_age_days":7,"max_shows":2,"min_interval_hours":24},"tutorial":{"ios":[],"android":[]}}';
  v_bad jsonb[];
  v_item jsonb;
  v_claimed_credits numeric;
  v_claimed_users integer;
BEGIN
  PERFORM admin.validate_managed_config_value('bio_link_config', v_old, NULL);
  PERFORM admin.validate_managed_config_value('bio_link_config', v_new, NULL);
  v_bad := ARRAY[
    jsonb_set(v_new, '{cap_days}', '0'),
    jsonb_set(v_new, '{cap_days}', '31'),
    jsonb_set(v_new, '{cap_days}', '3.5'),
    jsonb_set(v_new, '{cap_days}', '"3"'),
    v_new || '{"extra":1}'
  ];
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('bio_link_config', v_item, NULL);
      RAISE EXCEPTION 'bad bio_link_config accepted: %', v_item;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;

  -- 权限
  IF has_function_privilege('anon', 'billing.accrue_bio_link_reward(uuid,date,integer,integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'billing.claim_bio_link_rewards(uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'features.list_bio_link_scan_candidates(date,integer,integer)', 'EXECUTE')
     OR has_table_privilege('anon', 'features.bio_link_states', 'SELECT')
     OR has_table_privilege('service_role', 'features.bio_link_states', 'DELETE') THEN
    RAISE EXCEPTION 'privileges too wide';
  END IF;
  IF NOT has_function_privilege('service_role', 'billing.accrue_bio_link_reward(uuid,date,integer,integer)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.claim_bio_link_rewards(uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.get_bio_link_vault_summary(uuid,date)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'features.list_bio_link_scan_candidates(date,integer,integer)', 'EXECUTE')
     OR NOT has_table_privilege('first_token_metrics_reader', 'analytics.bio_link_daily', 'SELECT') THEN
    RAISE EXCEPTION 'privileges too narrow';
  END IF;

  -- 看板视图：总领取人数 = A(1) + E(1) + B(1) + C(1) = 4，总领取星尘 = 16 + 16 + 90 + 60 = 182
  SELECT sum(claimed_users), sum(claimed_credits) INTO v_claimed_users, v_claimed_credits
  FROM analytics.bio_link_daily;
  IF v_claimed_users <> 4 OR v_claimed_credits <> 182 THEN
    RAISE EXCEPTION 'analytics claimed totals wrong: users=% credits=%', v_claimed_users, v_claimed_credits;
  END IF;
END
$t$;
SQL

# 7. 再跑一遍迁移：数据不变
before="$("${psql_run[@]}" -At -c "SELECT (SELECT count(*) FROM billing.bio_link_rewards) || '/' || (SELECT count(*) FROM features.bio_link_states) || '/' || (SELECT count(*) FROM billing.wallet_ledger)")"
"${psql_run[@]}" >/dev/null < "$mig/20261211_bio_link_vault.sql"
after="$("${psql_run[@]}" -At -c "SELECT (SELECT count(*) FROM billing.bio_link_rewards) || '/' || (SELECT count(*) FROM features.bio_link_states) || '/' || (SELECT count(*) FROM billing.wallet_ledger)")"
if [[ "$before" != "$after" ]]; then
  echo "rerun changed data: $before -> $after" >&2
  exit 1
fi

echo "OK: 20261211_bio_link_vault migration verified (backfill, cap, claim, race, scan, rerun all pass)"
