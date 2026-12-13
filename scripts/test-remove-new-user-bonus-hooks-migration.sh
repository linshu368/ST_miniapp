#!/usr/bin/env bash
# 20261211_remove_new_user_bonus_hooks.sql on disposable PG17.
# Disposable container only (--network none). No remote URI or user data.
# Base = fixtures/remove_new_user_bonus_hooks_baseline.sql (production 2026-12-11 table shapes + function text);
# md5 of every function in the chain must equal production before the migration runs.
# 同一组场景（注册送币、新手/老用户/VIP 签到、同日重复签到、实验关闭且有历史分组）迁移前后各跑一遍，
# 发放金额、钱包、流水与签到返回必须完全一致。
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-new-user-bonus-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"
migration="$mig/20261211_remove_new_user_bonus_hooks.sql"
baseline="$mig/fixtures/remove_new_user_bonus_hooks_baseline.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_db() { local db=$1; shift; docker exec -i "$task_container" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
q() { psql_db postgres -At -c "$1"; }
fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [[ "$2" == "$3" ]] || fail "$1: expected [$3], got [$2]"; echo "ok - $1"; }

psql_db postgres >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
SQL
load_baseline() {
  psql_db "$1" >/dev/null < "$baseline"
  psql_db "$1" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA app_core, billing, features, analytics TO service_role;
SQL
}
load_baseline postgres

# 1. 底座函数原文与生产一致（2026-12-11 只读采集，去 CR 后 md5）
expected_md5="$(cat <<'EOF'
admin.assert_vip_json_int|dfab0c77eae70f2384d7a1f03469bc66
admin.validate_vip_checkin_bonus_config|a798275325a99c7a3254b4021e7bcece
analytics.resolve_experiment_config|bf46012cea11949f4e3efd7d36287312
billing.grant_bonus_credits|9a26f3d08b5b7cb71caabd8b917035b7
billing.grant_new_user_signup_bonus|19119ebfadb3ace6cc7bdfc0f6e67e13
billing.grant_vip_reward|41bf167d0467878292f44056295af60f
features.claim_daily_checkin|a2882d7956ad9f7fe00aabdd41cbd0a7
EOF
)"
md5_sql="SELECT n.nspname || '.' || p.proname || '|' || md5(replace(pg_get_functiondef(p.oid), chr(13), ''))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('admin', 'analytics', 'billing', 'features') AND p.prokind = 'f'
  ORDER BY (n.nspname || '.' || p.proname) COLLATE \"C\";"
actual_md5="$(q "$md5_sql")"
if [[ "$actual_md5" != "$expected_md5" ]]; then
  echo "baseline functions differ from production:" >&2
  diff <(echo "$expected_md5") <(echo "$actual_md5") >&2 || true
  exit 1
fi
echo "ok - baseline function text matches production"

# 2. 配置与生产同形：实验 exp_new_user_bonus 已关（参数仍在），另一个实验开着；三档签到额度与注册送币
psql_db postgres >/dev/null <<'SQL'
INSERT INTO app_core.runtime_config (key, value, version) VALUES
  ('growth_experiments', '{
     "exp_new_user_bonus": {"enabled": false, "eligible_since": "2026-11-30T13:15:00+08:00", "split_bps": 5000, "salt": "v1", "overrides": {},
       "params": {"control": {"signup_bonus_credits": 200, "checkin_new_user_credits": 60}, "treatment": {"signup_bonus_credits": 60, "checkin_new_user_credits": 20}}},
     "2026-12-11-trial-24h": {"enabled": true, "eligible_since": null, "split_bps": 5000, "salt": "v1", "overrides": {},
       "params": {"control": {"trial_hours": 36}, "treatment": {"trial_hours": 24}}}}'::jsonb, 3),
  ('miniapp_new_user_signup_bonus_credits', '200'::jsonb, 1),
  ('miniapp_checkin_new_user_credits', '60'::jsonb, 1),
  ('miniapp_checkin_veteran_credits', '15'::jsonb, 1),
  ('vip_checkin_bonus_config', '{"bonus_credits": 100, "main_credits": 50}'::jsonb, 4);

-- 同一组场景，p 区分批次；返回去掉 id/时间后的结果，迁移前后必须相同
CREATE SCHEMA t;
CREATE FUNCTION t.uid(p int, n int) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT md5(p || '-' || n)::uuid $$;
CREATE FUNCTION t.run(p int) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
  v_new uuid := t.uid(p, 1); v_vet uuid := t.uid(p, 2); v_vip uuid := t.uid(p, 3);
  v_out jsonb := '{}'::jsonb; v_res jsonb; v_err text;
BEGIN
  INSERT INTO app_core.users (id, tg_id, created_at) VALUES
    (v_new, p || '001', now() - interval '1 day'),
    (v_vet, p || '002', now() - interval '20 days'),
    (v_vip, p || '003', now() - interval '20 days');
  INSERT INTO billing.vip_memberships (user_id, valid_from, valid_until, last_plan_id)
    VALUES (v_vip, now() - interval '2 days', now() + interval '5 days', 'week');
  -- 实验开着时入过 treatment 组的新用户：实验关闭后照默认发
  INSERT INTO analytics.experiment_assignments (user_id, experiment_key, variant) VALUES (v_new, 'exp_new_user_bonus', 'treatment');

  SET LOCAL ROLE service_role;
  PERFORM billing.grant_new_user_signup_bonus(v_new);
  PERFORM billing.grant_new_user_signup_bonus(v_new);  -- 幂等：只发一次
  FOREACH v_res IN ARRAY ARRAY[
    features.claim_daily_checkin(v_new), features.claim_daily_checkin(v_vet), features.claim_daily_checkin(v_vip)] LOOP
    v_out := v_out || jsonb_build_object(v_res #>> '{checkin,reward_tier}',
      (v_res -> 'checkin') - 'claimed_at' - 'next_claim_at' - 'wallet_ledger_id'
      || jsonb_build_object('wallet_main', v_res #> '{wallet,main_credits}', 'wallet_bonus', v_res #> '{wallet,bonus_credits}'));
  END LOOP;
  BEGIN
    PERFORM features.claim_daily_checkin(v_new);
  EXCEPTION WHEN raise_exception THEN v_err := regexp_replace(SQLERRM, ':.*$', '');
  END;
  RESET ROLE;

  RETURN v_out || jsonb_build_object(
    'second_claim', v_err,
    'ledger', (SELECT jsonb_agg(jsonb_build_object(
        'who', CASE l.user_id WHEN v_new THEN 'new' WHEN v_vet THEN 'veteran' ELSE 'vip' END,
        'entry_type', l.entry_type, 'amount', l.amount, 'main_delta', l.main_delta, 'bonus_delta', l.bonus_delta,
        'balance_main', l.balance_main, 'balance_bonus', l.balance_bonus, 'reference_type', l.reference_type,
        'reference_is_user', l.reference_id = l.user_id::text,
        'metadata', l.metadata - 'claimed_at' - 'vip_valid_until',
        'has_vip_valid_until', l.metadata ? 'vip_valid_until' AND l.metadata ->> 'vip_valid_until' IS NOT NULL)
      ORDER BY l.user_id = v_vip, l.user_id = v_vet, l.entry_type, l.amount)
      FROM billing.wallet_ledger l WHERE l.user_id IN (v_new, v_vet, v_vip)),
    'checkins', (SELECT jsonb_agg(reward_credits ORDER BY reward_credits) FROM features.daily_checkins
      WHERE user_id IN (v_new, v_vet, v_vip)),
    'assignments', (SELECT count(*) FROM analytics.experiment_assignments WHERE user_id IN (v_new, v_vet, v_vip)));
END $$;
SQL

before="$(q "SELECT jsonb_pretty(t.run(1))")"
expect "old functions pay configured amounts" "$(q "SELECT (SELECT amount FROM billing.wallet_ledger WHERE user_id = t.uid(1,1) AND entry_type = 'adjustment') || '/' || (SELECT string_agg(reward_credits::text, ',' ORDER BY reward_credits) FROM features.daily_checkins WHERE user_id IN (t.uid(1,1), t.uid(1,2), t.uid(1,3)))")" "200.0/15,60,150"
acl_sql="SELECT string_agg(p.proname || ' ' || pg_get_userbyid(p.proowner) || ' ' || p.proacl::text || ' ' || p.proconfig::text || ' ' || p.prosecdef, E'\n' ORDER BY p.proname)
  FROM pg_proc p WHERE p.oid IN ('billing.grant_new_user_signup_bonus(uuid)'::regprocedure, 'features.claim_daily_checkin(uuid)'::regprocedure)"
acl_before="$(q "$acl_sql")"

# 3. 执行迁移
psql_db postgres >/dev/null < "$migration"
expect "owner/acl/search_path/security definer unchanged" "$(q "$acl_sql")" "$acl_before"
expect "no hook left" "$(q "SELECT count(*) FROM pg_proc WHERE oid IN ('billing.grant_new_user_signup_bonus(uuid)'::regprocedure, 'features.claim_daily_checkin(uuid)'::regprocedure) AND pg_get_functiondef(oid) ~ '(resolve_experiment_config|exp_new_user_bonus|v_exp)'")" "0"
echo "new md5:"; q "$md5_sql" | grep -E "grant_new_user_signup_bonus|claim_daily_checkin"

# 4. 同一组场景迁移后结果完全一致
after="$(q "SELECT jsonb_pretty(t.run(2))")"
if [[ "$before" != "$after" ]]; then
  diff <(echo "$before") <(echo "$after") >&2 || true
  fail "results differ before/after migration"
fi
echo "ok - signup bonus, new/veteran/vip check-in, same-day retry identical before and after"
echo "$after" | grep -E '"(reward_credits|second_claim|assignments)"' | sort | uniq -c

# 5. 默认值路径：删掉注册送币与新手签到配置后按 600 / 60 发（新函数）
q "DELETE FROM app_core.runtime_config WHERE key IN ('miniapp_new_user_signup_bonus_credits', 'miniapp_checkin_new_user_credits');" >/dev/null
q "INSERT INTO app_core.users (id, tg_id) VALUES (t.uid(3,1), '3001');" >/dev/null
q "SET ROLE service_role; SELECT billing.grant_new_user_signup_bonus(md5('3-1')::uuid); SELECT features.claim_daily_checkin(md5('3-1')::uuid);" >/dev/null
expect "defaults 600 signup / 60 check-in" "$(q "SELECT string_agg(amount::text, ',' ORDER BY amount) FROM billing.wallet_ledger WHERE user_id = t.uid(3,1)")" "60.0,600.0"

# 6. 重跑无变化
migrated_md5="$(q "$md5_sql")"
psql_db postgres >/dev/null < "$migration"
expect "rerun keeps functions" "$(q "$md5_sql")" "$migrated_md5"

# 7. 现行函数不是审核过的原文时拒绝执行
q "CREATE DATABASE guard_db" >/dev/null
load_baseline guard_db
psql_db guard_db -c "ALTER FUNCTION features.claim_daily_checkin(uuid) SET search_path TO pg_catalog, public;" >/dev/null
if out=$(psql_db guard_db < "$migration" 2>&1); then fail "guard: migration ran on unexpected function text"; fi
[[ "$out" == *'differs from the reviewed production text'* ]] || fail "guard: unexpected error [$out]"
expect "guard keeps old signup function" "$(psql_db guard_db -At -c "SELECT pg_get_functiondef('billing.grant_new_user_signup_bonus(uuid)'::regprocedure) LIKE '%exp_new_user_bonus%'")" "t"

echo "all checks passed"
