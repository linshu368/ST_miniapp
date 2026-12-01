#!/usr/bin/env bash
# 20261201_novel_paywall.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data, model or real billing calls.
# Builds the production shape of billing as of 2026-12-01 (harness + 20261126 status refresh applied),
# plus a minimal admin validator stand-in with the production novel_feed_config anchor, applies the
# migration twice and checks every money path, including two sessions racing on the same purchase.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-novel-paywall-${RANDOM}-$$"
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

# Production-shaped billing prerequisites (same cut as test-status-refresh-charge-migration.sh).
python3 - "$mig" "$task_temp/setup.sql" <<'PY'
import re, sys
mig, out = sys.argv[1], sys.argv[2]
read = lambda name: open(f"{mig}/{name}", encoding="utf-8").read()
def cut(text, start, end):
    i = text.index(start)
    j = text.index(end, i) + len(end)
    return text[i:j]
harness = read("fixtures/vip_billing_t2_harness.sql").split("CREATE TABLE IF NOT EXISTS billing.payment_orders")[0]
usage = re.search(r"CREATE TABLE IF NOT EXISTS billing\.usage_charges \([\s\S]*?\n\);", read("20261120_db_reorg_p6b1a_usage_charges_expand.sql")).group(0)
debit = cut(read("fixtures/chat_reservation_production_functions.sql"),
            "CREATE OR REPLACE FUNCTION billing.apply_wallet_debit", "$function$;")
reservations = read("20261123_chat_wallet_reservations.sql")
protect = cut(reservations, "CREATE OR REPLACE FUNCTION billing.protect_chat_reserved_balance",
              "EXECUTE FUNCTION billing.protect_chat_reserved_balance();")
guard = cut(reservations, "CREATE OR REPLACE FUNCTION billing.guard_chat_reservation",
            "EXECUTE FUNCTION billing.guard_chat_reservation();")
production_ledger_check = """ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (
  (entry_type = ANY (ARRAY['recharge','chat_debit','refund','adjustment','checkin_bonus','wish_reward','invite_reward',
    'community_reward','image_generation','vip_bonus','image_plaza_generation','image_plaza_share_reward']))
  OR (entry_type = ANY (ARRAY['creator_reward','creator_reward_reversal']))
  OR (entry_type = 'survey_reward')
  OR (entry_type = ANY (ARRAY['media_plaza_video_reserve','media_plaza_video_refund']))) NOT VALID;
COMMENT ON CONSTRAINT wallet_ledger_entry_type_check ON billing.wallet_ledger IS 'ledger types';"""
# 生产同构的 usage_charges_subject_idx（已解锁检查依赖它）
subject_idx = "CREATE INDEX usage_charges_subject_idx ON billing.usage_charges USING btree (kind, subject_id) WHERE (subject_id IS NOT NULL);"
with open(out, "w", encoding="utf-8") as f:
    f.write("\n".join([
        harness,
        "ALTER TABLE billing.wallet_ledger ADD COLUMN debit_key text UNIQUE;",
        production_ledger_check,
        usage,
        "ALTER TABLE billing.usage_charges ADD COLUMN reserved_main_credits numeric(14,1) NOT NULL DEFAULT 0,"
        " ADD COLUMN reserved_bonus_credits numeric(14,1) NOT NULL DEFAULT 0;",
        subject_idx,
        debit,
        "REVOKE ALL ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;",
        "GRANT EXECUTE ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) TO service_role;",
        protect, guard,
    ]) + "\n")
PY
"${task_psql[@]}" <"$task_temp/setup.sql" >/dev/null
"${task_psql[@]}" <"$mig/20261126_status_refresh_charge.sql" >/dev/null

# Admin stand-in: same dispatch shape and anchor indentation as production (novel_feed_config branch present).
"${task_psql[@]}" >/dev/null <<'SQL'
CREATE SCHEMA IF NOT EXISTS admin;
CREATE TABLE admin.managed_config_keys (
  config_key text PRIMARY KEY, managed_via text NOT NULL, retired_at timestamptz, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.managed_config_keys(config_key, managed_via) VALUES ('novel_feed_config', 'operations_config');
CREATE FUNCTION admin.is_managed_config_key(p_key text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM admin.managed_config_keys WHERE config_key = p_key AND retired_at IS NULL) $$;
CREATE FUNCTION admin.validate_managed_config_value(p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text)
 RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF admin.is_managed_config_key(p_config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config key is not managed by admin: %', p_config_key USING ERRCODE = '22023';
  END IF;
  CASE p_config_key
    WHEN 'novel_feed_config' THEN
      IF p_value IS NULL OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 7 THEN
        RAISE EXCEPTION 'novel_feed_config requires 7 keys' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key
        USING ERRCODE = '22023';
  END CASE;
END;
$function$;
SQL

prosrc() { "${task_psql[@]}" -At -c "SELECT prosrc FROM pg_proc WHERE oid='billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure"; }
prosrc >"$task_temp/before.txt"
"${task_psql[@]}" <"$mig/20261201_novel_paywall.sql" >/dev/null
prosrc >"$task_temp/after1.txt"
# Replay must be a no-op.
"${task_psql[@]}" <"$mig/20261201_novel_paywall.sql" >/dev/null
prosrc >"$task_temp/after2.txt"
cmp -s "$task_temp/after1.txt" "$task_temp/after2.txt" || { echo "FAIL: replay changed apply_wallet_debit" >&2; exit 1; }
diff "$task_temp/before.txt" "$task_temp/after1.txt" >"$task_temp/guard.diff" || true
changed="$(grep -c '^[<>]' "$task_temp/guard.diff" || true)"
[[ "$changed" == "2" ]] || { echo "FAIL: apply_wallet_debit changed $changed lines, expected exactly the guard line" >&2; cat "$task_temp/guard.diff" >&2; exit 1; }
grep -q "'status_refresh', 'novel_unlock') THEN" "$task_temp/guard.diff" || { echo "FAIL: guard line not widened" >&2; exit 1; }
[[ "$("${task_psql[@]}" -At -c "SELECT count(*) FROM pg_proc WHERE proname='validate_managed_config_value' AND strpos(prosrc, 'novel_paywall_config') > 0")" == "1" ]] \
  || { echo "FAIL: validator branch missing" >&2; exit 1; }

"${task_psql[@]}" <<'SQL'
-- Users: A bonus-only, B mixed, C short, D held by a chat reservation.
INSERT INTO app_core.users(id) VALUES
  ('a0000000-0000-4000-8000-000000000001'),('b0000000-0000-4000-8000-000000000001'),
  ('c0000000-0000-4000-8000-000000000001'),('d0000000-0000-4000-8000-000000000001');
INSERT INTO billing.user_wallets(user_id, main_credits, bonus_credits) VALUES
  ('a0000000-0000-4000-8000-000000000001', 0, 400),
  ('b0000000-0000-4000-8000-000000000001', 500, 100),
  ('c0000000-0000-4000-8000-000000000001', 100, 79),
  ('d0000000-0000-4000-8000-000000000001', 200, 0);
INSERT INTO billing.usage_charges(id, user_id, kind, status, reserved_main_credits)
  VALUES ('d1000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'chat_text', 'reserved', 150);

DO $t$
DECLARE
  n1 CONSTANT uuid := '11111111-0000-4000-8000-000000000001';
  n2 CONSTANT uuid := '22222222-0000-4000-8000-000000000002';
  r jsonb; w record; l record; c record; n int;
BEGIN
  -- A: bonus covers everything.
  r := billing.charge_novel_unlock('a1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', n1, 180);
  IF r->>'status' <> 'charged' THEN RAISE EXCEPTION 'A status %', r; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF w.main_credits <> 0 OR w.bonus_credits <> 220 THEN RAISE EXCEPTION 'A wallet % %', w.main_credits, w.bonus_credits; END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE reference_id = 'a1000000-0000-4000-8000-000000000001';
  IF l.entry_type <> 'novel_unlock' OR l.reference_type <> 'novel_unlock' OR l.amount <> -180
     OR l.bonus_delta <> -180 OR l.main_delta <> 0 OR l.debit_key <> 'novel_unlock:a1000000-0000-4000-8000-000000000001' THEN
    RAISE EXCEPTION 'A ledger %', to_jsonb(l);
  END IF;
  SELECT * INTO c FROM billing.usage_charges WHERE id = 'a1000000-0000-4000-8000-000000000001';
  IF c.kind <> 'novel_unlock' OR c.status <> 'charged' OR c.charged_credits <> 180 OR c.quoted_credits <> 180
     OR c.subject_id <> n1 OR c.debit_ledger_id <> l.id OR c.wallet_policy <> 'main_then_bonus'
     OR c.settled_at IS NULL OR (c.quote #>> '{charge,bonus_credits}')::numeric <> 180 THEN
    RAISE EXCEPTION 'A charge %', to_jsonb(c);
  END IF;

  -- Same book again with a NEW charge id (client retry): no second debit, points at the first charge.
  r := billing.charge_novel_unlock('a2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', n1, 180);
  IF r->>'status' <> 'already_charged' OR r->>'charge_id' <> 'a1000000-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'A replay %', r; END IF;
  SELECT count(*) INTO n FROM billing.wallet_ledger WHERE user_id = 'a0000000-0000-4000-8000-000000000001';
  IF n <> 1 THEN RAISE EXCEPTION 'A replay ledger rows %', n; END IF;
  IF EXISTS (SELECT 1 FROM billing.usage_charges WHERE id = 'a2000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'A replay wrote a row'; END IF;
  -- A different book is a separate purchase.
  r := billing.charge_novel_unlock('a3000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', n2, 180);
  IF r->>'status' <> 'charged' THEN RAISE EXCEPTION 'A second book %', r; END IF;

  -- B: bonus first, rest from main.
  r := billing.charge_novel_unlock('b1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', n1, 180);
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = 'b0000000-0000-4000-8000-000000000001';
  IF r->>'status' <> 'charged' OR w.main_credits <> 420 OR w.bonus_credits <> 0
     OR (r #>> '{split,main_credits}')::numeric <> 80 OR (r #>> '{split,bonus_credits}')::numeric <> 100 THEN
    RAISE EXCEPTION 'B % wallet % %', r, w.main_credits, w.bonus_credits;
  END IF;

  -- C: 179 < 180 → insufficient, nothing written, can buy later.
  r := billing.charge_novel_unlock('c1000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', n1, 180);
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = 'c0000000-0000-4000-8000-000000000001';
  IF r->>'status' <> 'insufficient' OR w.main_credits <> 100 OR w.bonus_credits <> 79 THEN RAISE EXCEPTION 'C % %', r, to_jsonb(w); END IF;
  IF EXISTS (SELECT 1 FROM billing.usage_charges WHERE user_id = 'c0000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'C row written'; END IF;
  IF EXISTS (SELECT 1 FROM billing.wallet_ledger WHERE user_id = 'c0000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'C ledger written'; END IF;
  UPDATE billing.user_wallets SET main_credits = 101 WHERE user_id = 'c0000000-0000-4000-8000-000000000001';
  r := billing.charge_novel_unlock('c2000000-0000-4000-8000-000000000001', 'c0000000-0000-4000-8000-000000000001', n1, 180);
  IF r->>'status' <> 'charged' THEN RAISE EXCEPTION 'C after top-up %', r; END IF;

  -- D: 200 main but 150 held by a chat turn → refuses, reservation intact.
  r := billing.charge_novel_unlock('d2000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', n1, 180);
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = 'd0000000-0000-4000-8000-000000000001';
  IF r->>'status' <> 'insufficient' OR w.main_credits <> 200 THEN RAISE EXCEPTION 'D % %', r, w.main_credits; END IF;
  IF (SELECT reserved_main_credits FROM billing.usage_charges WHERE id = 'd1000000-0000-4000-8000-000000000001') <> 150 THEN
    RAISE EXCEPTION 'D reservation changed';
  END IF;

  -- Reusing someone else's charge id is an error.
  BEGIN
    PERFORM billing.charge_novel_unlock('a1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', n2, 180);
    RAISE EXCEPTION 'reused charge id accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'CHARGE_ID_CONFLICT' THEN RAISE; END IF;
  END;

  -- Bad amounts.
  BEGIN
    PERFORM billing.charge_novel_unlock('e1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', n2, 1.5);
    RAISE EXCEPTION 'fractional amount accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_AMOUNT' THEN RAISE; END IF;
  END;
  BEGIN
    PERFORM billing.charge_novel_unlock('e2000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', n2, 0);
    RAISE EXCEPTION 'zero amount accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_AMOUNT' THEN RAISE; END IF;
  END;

  -- Status refresh still works; unknown types still rejected.
  r := billing.charge_status_refresh('f1000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', n2, 6);
  IF r->>'status' <> 'charged' THEN RAISE EXCEPTION 'status refresh %', r; END IF;
  BEGIN
    PERFORM billing.apply_wallet_debit('b0000000-0000-4000-8000-000000000001', 'bogus:1', 'main_only', 1, 'bogus', 'bogus', 'x', '{}');
    RAISE EXCEPTION 'bogus type accepted';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'INVALID_AMOUNT' THEN RAISE; END IF;
  END;
  BEGIN
    INSERT INTO billing.usage_charges(id, user_id, kind, status) VALUES (gen_random_uuid(), 'b0000000-0000-4000-8000-000000000001', 'bogus', 'charged');
    RAISE EXCEPTION 'bogus kind accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  IF NOT (SELECT convalidated FROM pg_constraint WHERE conname = 'usage_charges_kind_check') THEN RAISE EXCEPTION 'kind check not validated'; END IF;
  IF (SELECT convalidated FROM pg_constraint WHERE conname = 'wallet_ledger_entry_type_check') THEN RAISE EXCEPTION 'ledger check got validated'; END IF;
  IF obj_description((SELECT oid FROM pg_constraint WHERE conname = 'wallet_ledger_entry_type_check'), 'pg_constraint') IS DISTINCT FROM 'ledger types' THEN
    RAISE EXCEPTION 'ledger check comment lost';
  END IF;

  IF has_function_privilege('anon', 'billing.charge_novel_unlock(uuid,uuid,uuid,numeric)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'billing.charge_novel_unlock(uuid,uuid,uuid,numeric)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.charge_novel_unlock(uuid,uuid,uuid,numeric)', 'EXECUTE') THEN
    RAISE EXCEPTION 'privileges differ';
  END IF;
END;
$t$;
SQL

# Two sessions racing on the same (user, book) with different charge ids: exactly one debit.
"${task_psql[@]}" -c "INSERT INTO app_core.users(id) VALUES ('99000000-0000-4000-8000-000000000001');
  INSERT INTO billing.user_wallets(user_id, main_credits, bonus_credits) VALUES ('99000000-0000-4000-8000-000000000001', 1000, 0);" >/dev/null
race_book="33333333-0000-4000-8000-000000000003"
"${task_psql[@]}" -At >"$task_temp/race1.txt" <<SQL &
BEGIN;
SELECT billing.charge_novel_unlock('99100000-0000-4000-8000-000000000001', '99000000-0000-4000-8000-000000000001', '$race_book', 180)->>'status';
SELECT pg_sleep(2);
COMMIT;
SQL
race1=$!
sleep 0.7
"${task_psql[@]}" -At -c "SELECT billing.charge_novel_unlock('99200000-0000-4000-8000-000000000001', '99000000-0000-4000-8000-000000000001', '$race_book', 180)->>'status'" >"$task_temp/race2.txt"
wait "$race1"
grep -qx charged "$task_temp/race1.txt" || { echo "FAIL: race first $(cat "$task_temp/race1.txt")" >&2; exit 1; }
grep -qx already_charged "$task_temp/race2.txt" || { echo "FAIL: race second $(cat "$task_temp/race2.txt")" >&2; exit 1; }
[[ "$("${task_psql[@]}" -At -c "SELECT count(*) || ':' || (SELECT main_credits FROM billing.user_wallets WHERE user_id='99000000-0000-4000-8000-000000000001') FROM billing.wallet_ledger WHERE user_id='99000000-0000-4000-8000-000000000001'")" == "1:820.0" ]] \
  || { echo "FAIL: race debited more than once" >&2; exit 1; }

# An unexpected apply_wallet_debit guard must abort the whole migration with nothing changed.
"${task_psql[@]}" >/dev/null <<'SQL'
DROP FUNCTION billing.charge_novel_unlock(uuid,uuid,uuid,numeric);
DO $tamper$
DECLARE d text := pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure);
BEGIN
  EXECUTE replace(d, ', ''novel_unlock'') THEN', ', ''novel_unlock'', ''other'') THEN');
END;
$tamper$;
SQL
if "${task_psql[@]}" <"$mig/20261201_novel_paywall.sql" >/dev/null 2>"$task_temp/tamper.err"; then
  echo "FAIL: migration accepted an unknown wallet guard" >&2; exit 1
fi
grep -q "unknown or duplicate entry guard" "$task_temp/tamper.err" || { cat "$task_temp/tamper.err" >&2; exit 1; }
[[ "$("${task_psql[@]}" -At -c "SELECT to_regprocedure('billing.charge_novel_unlock(uuid,uuid,uuid,numeric)') IS NULL")" == "t" ]] \
  || { echo "FAIL: aborted migration left the function behind" >&2; exit 1; }

echo "novel paywall migration: OK"
