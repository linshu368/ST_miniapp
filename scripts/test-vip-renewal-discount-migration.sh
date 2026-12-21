#!/usr/bin/env bash
# 20261218_vip_renewal_discount.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data or real Telegram calls.
# Base = fixtures/vip_renewal_discount_baseline.sql (production 2026-12-18 table shapes + pre-migration function text);
# md5 of every function the migration touches must equal production before the migration runs.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-vip-renewal-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"
file="$mig/20261218_vip_renewal_discount.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
SQL
"${psql_run[@]}" >/dev/null < "$mig/fixtures/vip_renewal_discount_baseline.sql"
"${psql_run[@]}" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA app_core, admin, billing, features TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA app_core, admin, billing TO service_role;
GRANT ALL ON features.notifications, features.user_marks, features.bot_pm_permissions TO service_role;
SQL

# 1. 底座函数原文与生产一致（2026-12-18 只读采集，TEST 相同）
expected_md5="$(cat <<'EOF'
admin.validate_managed_config_value|43e09670be327efb16eb86cd6253a204
features.insert_due_vip_expiry_reminder|23d7d0fcbcfbc2af5b87de160a45d647
features.insert_vip_expiry_reminder|e4777ded6a3b7ffd418be5edaa0fe727
features.list_vip_expiry_reminder_candidates|fe9709b24aeffc6458cc098dcd1f47e1
features.record_growth_prompt_event|5dafdd31c7f4b38c12050c34227b0677
features.vip_expiry_reminder_business_key|cee5f89d9e67b0b34bc73bdabda64bff
features.vip_expiry_reminder_window|a24f190837d2b49c12ebcddfb495c798
EOF
)"
actual_md5="$("${psql_run[@]}" -At -F '|' <<'SQL'
SELECT n.nspname || '.' || p.proname, md5(replace(pg_get_functiondef(p.oid), chr(13), ''))
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('admin', 'features')
ORDER BY (n.nspname || '.' || p.proname) COLLATE "C";
SQL
)"
if [[ "$actual_md5" != "$expected_md5" ]]; then
  echo "baseline functions differ from production:" >&2
  diff <(echo "$expected_md5") <(echo "$actual_md5") >&2 || true
  exit 1
fi

# 2. 迁移前的数据：旧订单、旧 expiring_soon 提醒、几种到期时间的会员
"${psql_run[@]}" >/dev/null <<'SQL'
INSERT INTO app_core.users (id, tg_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', '1001'),  -- 3 天后到期：renewal_open
  ('b0000000-0000-4000-8000-000000000002', '1002'),  -- 今天稍后到期：expires_today
  ('c0000000-0000-4000-8000-000000000003', '1003'),  -- 刚过期：不提醒
  ('d0000000-0000-4000-8000-000000000004', '1004'),  -- 8 天后到期：还没进窗口
  ('e0000000-0000-4000-8000-000000000005', '1005');  -- 7 天整差 1 分钟：renewal_open
INSERT INTO billing.vip_memberships (user_id, valid_from, valid_until, last_plan_id) VALUES
  ('a0000000-0000-4000-8000-000000000001', now() - interval '28 days', now() + interval '3 days', 'month'),
  ('b0000000-0000-4000-8000-000000000002', now() - interval '30 days',
     (date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') + interval '1 day' - interval '1 second') AT TIME ZONE 'Asia/Shanghai',
     'month'),
  ('c0000000-0000-4000-8000-000000000003', now() - interval '31 days', now() - interval '1 minute', 'month'),
  ('d0000000-0000-4000-8000-000000000004', now() - interval '23 days', now() + interval '8 days', 'month'),
  ('e0000000-0000-4000-8000-000000000005', now() - interval '24 days', now() + interval '7 days' - interval '1 minute', 'month');
INSERT INTO billing.payment_orders (id, user_id, status, payment_type, amount_cents, credits_amount, expires_at,
                                    product_type, product_id, vip_duration_days, vip_bonus_credits)
VALUES
  ('MA-old-vip', 'a0000000-0000-4000-8000-000000000001', 'completed', 'wxpay', 5888, 0, now(), 'vip', 'month', 31, 3000),
  ('MA-old-credits', 'a0000000-0000-4000-8000-000000000001', 'completed', 'alipay', 600, 600, now(), 'credits', NULL, NULL, NULL);
INSERT INTO features.notifications (scope, category, title, body, user_id, is_published, kind, business_key, action_path, metadata)
VALUES ('official', 'system', 'VIP 即将到期', '旧提醒', 'a0000000-0000-4000-8000-000000000001', true, 'vip_expiry',
        'vip_expiry:legacy:expiring_soon', '/vip',
        '{"reminder_window":"expiring_soon","observed_valid_until":"2026-12-01T00:00:00.000000Z"}');
INSERT INTO admin.managed_config_keys (config_key, value_kind) VALUES ('free_zone_config', 'json');
SQL

# 3. 迁移连跑两遍（第二遍必须是空操作）
"${psql_run[@]}" >/dev/null < "$file"
"${psql_run[@]}" >/dev/null < "$file"

"${psql_run[@]}" <<'SQL'
DO $t$
DECLARE
  v_ids uuid[];
  v_result jsonb;
  v_count integer;
BEGIN
  -- 订单：旧行默认非续费；续费只能是月卡且带 1–31 天
  IF (SELECT bool_or(vip_renewal) OR bool_or(vip_free_chat_days IS NOT NULL) FROM billing.payment_orders) THEN
    RAISE EXCEPTION 'existing orders should default to non-renewal';
  END IF;
  INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, expires_at,
                                      product_type, product_id, vip_duration_days, vip_bonus_credits,
                                      vip_renewal, vip_free_chat_days)
  VALUES ('MA-renew', 'a0000000-0000-4000-8000-000000000001', 'wxpay', 5288, 0, now(), 'vip', 'month', 31, 3000, true, 6);
  BEGIN
    INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, expires_at, vip_renewal, vip_free_chat_days)
    VALUES ('MA-bad-1', 'a0000000-0000-4000-8000-000000000001', 'wxpay', 600, 600, now(), true, 6);
    RAISE EXCEPTION 'credits order accepted as renewal';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, expires_at,
                                        product_type, product_id, vip_duration_days, vip_bonus_credits, vip_renewal)
    VALUES ('MA-bad-2', 'a0000000-0000-4000-8000-000000000001', 'wxpay', 5288, 0, now(), 'vip', 'month', 31, 3000, true);
    RAISE EXCEPTION 'renewal without free-chat days accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, expires_at,
                                        product_type, product_id, vip_duration_days, vip_bonus_credits, vip_free_chat_days)
    VALUES ('MA-bad-3', 'a0000000-0000-4000-8000-000000000001', 'wxpay', 5888, 0, now(), 'vip', 'month', 31, 3000, 6);
    RAISE EXCEPTION 'free-chat days on a non-renewal order accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, expires_at,
                                        product_type, product_id, vip_duration_days, vip_bonus_credits,
                                        vip_renewal, vip_free_chat_days)
    VALUES ('MA-bad-4', 'a0000000-0000-4000-8000-000000000001', 'wxpay', 5288, 0, now(), 'vip', 'month', 31, 3000, true, 32);
    RAISE EXCEPTION '32 free-chat days accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 候选人：3 天后、7 天差 1 分钟 → renewal_open；今天稍后 → expires_today；过期 / 8 天后不在
  SELECT array_agg(id ORDER BY id) INTO v_ids FROM features.list_vip_expiry_reminder_candidates(100, NULL) AS id;
  IF v_ids IS DISTINCT FROM ARRAY[
    'a0000000-0000-4000-8000-000000000001',
    'b0000000-0000-4000-8000-000000000002',
    'e0000000-0000-4000-8000-000000000005'
  ]::uuid[] THEN
    RAISE EXCEPTION 'unexpected candidates %', v_ids;
  END IF;

  -- 插入：新窗口可写、旧窗口名被拒；写过就不再是候选人；重复调用幂等
  v_result := features.insert_vip_expiry_reminder(
    'a0000000-0000-4000-8000-000000000001', 'renewal_open',
    (SELECT valid_until FROM billing.vip_memberships WHERE user_id = 'a0000000-0000-4000-8000-000000000001'),
    'VIP 续费九折已开启', '到期前续费送 6 天免费畅聊。', '/vip');
  IF v_result ->> 'status' <> 'inserted' THEN RAISE EXCEPTION 'renewal_open insert: %', v_result; END IF;
  v_result := features.insert_vip_expiry_reminder(
    'a0000000-0000-4000-8000-000000000001', 'renewal_open',
    (SELECT valid_until FROM billing.vip_memberships WHERE user_id = 'a0000000-0000-4000-8000-000000000001'),
    'VIP 续费九折已开启', '到期前续费送 6 天免费畅聊。', '/vip');
  IF v_result ->> 'status' <> 'already_inserted' THEN RAISE EXCEPTION 'renewal_open rerun: %', v_result; END IF;
  v_result := features.insert_vip_expiry_reminder(
    'b0000000-0000-4000-8000-000000000002', 'expires_today',
    (SELECT valid_until FROM billing.vip_memberships WHERE user_id = 'b0000000-0000-4000-8000-000000000002'),
    'VIP 今日到期', '今天到期。', '/vip');
  IF v_result ->> 'status' <> 'inserted' THEN RAISE EXCEPTION 'expires_today insert: %', v_result; END IF;
  -- 窗口不对（今天到期的人传 renewal_open）：行锁内复核后跳过
  v_result := features.insert_vip_expiry_reminder(
    'b0000000-0000-4000-8000-000000000002', 'renewal_open',
    (SELECT valid_until FROM billing.vip_memberships WHERE user_id = 'b0000000-0000-4000-8000-000000000002'),
    't', 'b', '/vip');
  IF v_result ->> 'status' <> 'skipped_window' THEN RAISE EXCEPTION 'wrong window: %', v_result; END IF;
  -- 刚过期：不再发今日到期
  v_result := features.insert_vip_expiry_reminder(
    'c0000000-0000-4000-8000-000000000003', 'expires_today',
    (SELECT valid_until FROM billing.vip_memberships WHERE user_id = 'c0000000-0000-4000-8000-000000000003'),
    't', 'b', '/vip');
  IF v_result ->> 'status' <> 'skipped_window' THEN RAISE EXCEPTION 'expired still reminded: %', v_result; END IF;
  BEGIN
    PERFORM features.insert_vip_expiry_reminder(
      'e0000000-0000-4000-8000-000000000005', 'expiring_soon', now(), 't', 'b', '/vip');
    RAISE EXCEPTION 'legacy window accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT array_agg(id ORDER BY id) INTO v_ids FROM features.list_vip_expiry_reminder_candidates(100, NULL) AS id;
  IF v_ids IS DISTINCT FROM ARRAY['e0000000-0000-4000-8000-000000000005']::uuid[] THEN
    RAISE EXCEPTION 'candidates after insert %', v_ids;
  END IF;
  -- 分页游标
  SELECT count(*) INTO v_count
  FROM features.list_vip_expiry_reminder_candidates(100, 'e0000000-0000-4000-8000-000000000005');
  IF v_count <> 0 THEN RAISE EXCEPTION 'cursor did not advance'; END IF;

  -- 旧的 expiring_soon 行仍满足约束；新约束拒绝未知窗口名
  IF NOT EXISTS (SELECT 1 FROM features.notifications WHERE metadata ->> 'reminder_window' = 'expiring_soon') THEN
    RAISE EXCEPTION 'legacy reminder lost';
  END IF;
  BEGIN
    INSERT INTO features.notifications (scope, category, title, body, user_id, kind, business_key, metadata)
    VALUES ('official', 'system', 't', 'b', 'a0000000-0000-4000-8000-000000000001', 'vip_expiry', 'vip_expiry:x:bad',
            '{"reminder_window":"expired","observed_valid_until":"2026-12-01T00:00:00.000000Z"}');
    RAISE EXCEPTION 'unknown reminder window accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  IF to_regprocedure('features.insert_due_vip_expiry_reminder(uuid)') IS NOT NULL THEN
    RAISE EXCEPTION 'insert_due_vip_expiry_reminder should be dropped';
  END IF;

  -- 增长弹窗：vip_renewal 可记；同一天第二次被间隔挡住；未知 kind 仍被拒
  v_result := features.record_growth_prompt_event('a0000000-0000-4000-8000-000000000001', 'vip_renewal', 'shown', 1, 0);
  IF (v_result ->> 'recorded')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'vip_renewal shown: %', v_result; END IF;
  v_result := features.record_growth_prompt_event('a0000000-0000-4000-8000-000000000001', 'vip_renewal', 'shown', 2, 3600);
  IF (v_result ->> 'recorded')::boolean IS NOT FALSE THEN RAISE EXCEPTION 'same-day second show recorded: %', v_result; END IF;
  v_result := features.record_growth_prompt_event('a0000000-0000-4000-8000-000000000001', 'bio_link', 'shown', 1, 0);
  IF (v_result ->> 'recorded')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'bio_link broken: %', v_result; END IF;
  BEGIN
    PERFORM features.record_growth_prompt_event('a0000000-0000-4000-8000-000000000001', 'vip_renewal_x', 'shown', 1, 0);
    RAISE EXCEPTION 'unknown prompt accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'invalid growth prompt event' THEN RAISE; END IF;
  END;

  -- 私信投递表：主键占坑、取值约束
  INSERT INTO features.vip_renewal_dm_deliveries (user_id, valid_until, kind)
  VALUES ('a0000000-0000-4000-8000-000000000001', TIMESTAMPTZ '2026-12-27 10:00+08', 'renewal_open');
  INSERT INTO features.vip_renewal_dm_deliveries (user_id, valid_until, kind)
  VALUES ('a0000000-0000-4000-8000-000000000001', TIMESTAMPTZ '2026-12-27 10:00+08', 'renewal_open')
  ON CONFLICT DO NOTHING;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count <> 0 THEN RAISE EXCEPTION 'duplicate delivery claimed'; END IF;
  BEGIN
    INSERT INTO features.vip_renewal_dm_deliveries (user_id, valid_until, kind)
    VALUES ('a0000000-0000-4000-8000-000000000001', now(), 'reminder');
    RAISE EXCEPTION 'unknown dm kind accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE features.vip_renewal_dm_deliveries SET status = 'done';
    RAISE EXCEPTION 'unknown dm status accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 配置校验
  PERFORM admin.validate_managed_config_value('vip_renewal_config', '{"enabled":true,"price_cents":5288,"free_chat_days":6}', NULL);
  BEGIN
    PERFORM admin.validate_managed_config_value('vip_renewal_config', NULL, '{"enabled":true}');
    RAISE EXCEPTION 'text value accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  -- 旁边的 key 照常
  PERFORM admin.validate_managed_config_value('free_zone_config', '{"enabled":true}', NULL);
END
$t$;

-- 权限
DO $t$
BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'features.vip_renewal_dm_deliveries'::regclass) THEN
    RAISE EXCEPTION 'RLS off on deliveries';
  END IF;
  IF has_table_privilege('anon', 'features.vip_renewal_dm_deliveries', 'SELECT')
     OR has_table_privilege('authenticated', 'features.vip_renewal_dm_deliveries', 'INSERT')
     OR has_table_privilege('service_role', 'features.vip_renewal_dm_deliveries', 'DELETE')
     OR has_function_privilege('anon', 'features.list_vip_expiry_reminder_candidates(integer,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'features.insert_vip_expiry_reminder(uuid,text,timestamptz,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'features.record_growth_prompt_event(uuid,text,text,integer,integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'admin.validate_vip_renewal_config(jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'privileges too wide';
  END IF;
  IF NOT has_table_privilege('service_role', 'features.vip_renewal_dm_deliveries', 'INSERT')
     OR NOT has_table_privilege('service_role', 'features.vip_renewal_dm_deliveries', 'UPDATE')
     OR NOT has_function_privilege('service_role', 'features.list_vip_expiry_reminder_candidates(integer,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'features.insert_vip_expiry_reminder(uuid,text,timestamptz,text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'features.record_growth_prompt_event(uuid,text,text,integer,integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'privileges too narrow';
  END IF;
END
$t$;
SQL

# 4. 迁移再跑一遍：数据和函数原文都不变
snapshot_sql="SELECT (SELECT count(*) FROM features.notifications) || '/' || (SELECT count(*) FROM billing.payment_orders) || '/' ||
  (SELECT count(*) FROM features.vip_renewal_dm_deliveries) || '/' ||
  (SELECT md5(string_agg(md5(pg_get_functiondef(p.oid)), ',' ORDER BY p.oid)) FROM pg_proc p
     JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('admin', 'features'))"
before="$("${psql_run[@]}" -At -c "$snapshot_sql")"
"${psql_run[@]}" >/dev/null < "$file"
after="$("${psql_run[@]}" -At -c "$snapshot_sql")"
if [[ "$before" != "$after" ]]; then
  echo "rerun changed state: $before -> $after" >&2
  exit 1
fi

# 5. 原文对不上时拒绝执行：把窗口函数改成未知形状，迁移必须整份回滚
"${psql_run[@]}" >/dev/null <<'SQL'
CREATE OR REPLACE FUNCTION features.vip_expiry_reminder_window(p_valid_until timestamptz, p_now timestamptz)
 RETURNS text LANGUAGE sql STABLE SET search_path TO 'pg_catalog'
AS $function$ SELECT NULL::text $function$;
SQL
if "${psql_run[@]}" >/dev/null 2>&1 < "$file"; then
  echo "migration ran against an unknown function shape" >&2
  exit 1
fi

echo "OK: 20261218_vip_renewal_discount migration verified (base md5 = production, rerun is a no-op)"
