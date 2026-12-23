#!/usr/bin/env bash
# 20261222_chat_reply_images.sql + 20261223_chat_image_versions.sql on disposable PG17 (--network none). No remote URI, user data or real billing calls.
# 底座：fixtures/creator_reward_no_secondary_baseline.sql（12-16 前的生产 billing 结构与函数原文）＋20261216 迁移＋仓库里的免费次数函数、
# 运营配置分发函数；先逐个核对 8 个函数的 md5 与 2026-12-22 生产一致，再应用迁移两次并跑每条受理 / 结算 / 失败路径。
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-chat-image-${RANDOM}-$$"
task_temp="$(mktemp -d)"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; rm -rf "$task_temp"; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"
migration="$mig/20261222_chat_reply_images.sql"
versions="$mig/20261223_chat_image_versions.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
task_psql=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

python3 -I - "$mig" "$task_temp/setup.sql" <<'PY'
import sys
mig, out = sys.argv[1], sys.argv[2]
read = lambda name: open(f"{mig}/{name}", encoding="utf-8").read()
def cut(text, start, end):
    i = text.index(start)
    return text[i:text.index(end, i) + len(end)]
trial = read("20260921_feature_free_trial_checkin_reminder.sql")
schema = read("20260921_vip_billing_schema.sql")
keys = read("20261211_managed_config_key_validators.sql")
fn = "CREATE OR REPLACE FUNCTION "
roles = "\n".join(
    f"DO $r$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='{r}') THEN CREATE ROLE {r} NOLOGIN; END IF; END $r$;"
    for r in ("anon", "authenticated", "service_role"))
parts = [
    roles,
    read("fixtures/creator_reward_no_secondary_baseline.sql"),
    read("20261216_creator_reward_no_secondary.sql"),
    # 12-16 底座里这个触发器函数是精简写法，换回生产原文
    cut(read("fixtures/merge_bonus_into_main_baseline.sql"), fn + "billing.protect_chat_reserved_balance", "$function$;"),
    # 12-19 心愿悬赏给白名单加的一项
    """DO $w$ DECLARE d text := pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure);
    BEGIN IF strpos(d, 'wish_bounty_hold') = 0 THEN EXECUTE replace(d, '''novel_unlock'') THEN', '''novel_unlock'', ''wish_bounty_hold'') THEN'); END IF; END $w$;""",
    "CREATE TABLE app_core.runtime_config (key text PRIMARY KEY, value jsonb, text_value text, version integer DEFAULT 1);",
    "INSERT INTO app_core.runtime_config(key, value) VALUES ('feature_free_trial_limits', '{\"voice\": 3, \"basic_image\": 3}');",
    cut(schema, "CREATE TABLE billing.feature_free_trials (", "\n);"),
    "ALTER TABLE billing.feature_free_trials DROP CONSTRAINT feature_free_trials_ordinal_check,"
    " ADD CONSTRAINT feature_free_trials_ordinal_check CHECK (ordinal BETWEEN 1 AND 20);",
    cut(schema, "CREATE UNIQUE INDEX uq_feature_free_trials_reference", "WHERE status IN ('reserved', 'consumed');"),
    cut(trial, fn + "billing.reclaim_expired_feature_free_trials", "\n$$;"),
    cut(read("20260923_vip_strategy_media_limit_alignment.sql"), fn + "billing.reserve_feature_free_trial", "\n$$;"),
    cut(trial, fn + "billing.consume_feature_free_trial", "\n$$;"),
    cut(trial, fn + "billing.release_feature_free_trial", "\n$$;"),
    """CREATE SCHEMA storage; CREATE SCHEMA admin;
    CREATE TABLE experience.chat_sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE);
    ALTER TABLE experience.chat_history ADD COLUMN session_id uuid NOT NULL REFERENCES experience.chat_sessions(id) ON DELETE CASCADE;
    CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean DEFAULT false, file_size_limit bigint, allowed_mime_types text[]);
    CREATE TABLE admin.managed_config_keys (config_key text PRIMARY KEY, managed_via text NOT NULL, retired_at timestamptz, note text,
      created_at timestamptz NOT NULL DEFAULT now(), value_kind text, max_text_chars integer, validator text);""",
    cut(keys, fn + "admin.validate_json_object_config", "$function$;"),
    cut(keys, fn + "admin.validate_managed_config_value(", "$function$;"),
]
open(out, "w", encoding="utf-8").write("\n".join(parts) + "\n")
PY
"${task_psql[@]}" <"$task_temp/setup.sql" >/dev/null

# 底座必须和 2026-12-22 生产读到的函数正文一致，否则测的不是生产会执行的东西。
"${task_psql[@]}" -At -c "SELECT p.proname || '=' || md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname IN ('billing','admin') AND p.proname IN ('reclaim_expired_feature_free_trials','reserve_feature_free_trial','consume_feature_free_trial',
  'release_feature_free_trial','apply_wallet_debit','guard_chat_reservation','protect_chat_reserved_balance','validate_managed_config_value') ORDER BY 1" >"$task_temp/md5.txt"
cat >"$task_temp/production.txt" <<'TXT'
apply_wallet_debit=f206bc582b1d7e068f9c9741f2abc55f
consume_feature_free_trial=436534e4e42f0c092f0a9db0b8910654
guard_chat_reservation=9eeaa667605353456e6bd80f037b2bd5
protect_chat_reserved_balance=3ef183baead45b63f9201a24f7ca0e3c
reclaim_expired_feature_free_trials=5c9005552b5904c8402b14fc35a6181a
release_feature_free_trial=07064dfae0a8c8a62fce230d10a12022
reserve_feature_free_trial=29ca107a0dfa7d18d980328ea5770e86
validate_managed_config_value=5b86fc6c204c994ddb94af8f0514594f
TXT
diff "$task_temp/production.txt" "$task_temp/md5.txt" || { echo "FAIL: baseline functions differ from production" >&2; exit 1; }

"${task_psql[@]}" <"$migration" >/dev/null
"${task_psql[@]}" -At -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='usage_charges_kind_check'" >"$task_temp/kind1.txt"
"${task_psql[@]}" <"$migration" >/dev/null
"${task_psql[@]}" -At -c "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='usage_charges_kind_check'" >"$task_temp/kind2.txt"
cmp -s "$task_temp/kind1.txt" "$task_temp/kind2.txt" || { echo "FAIL: replay changed the kind constraint" >&2; exit 1; }
# 下面的用例全部按旧后端的 9 个参数调用，跑在新函数上
"${task_psql[@]}" <"$versions" >/dev/null
"${task_psql[@]}" <"$versions" >/dev/null
[[ "$("${task_psql[@]}" -At -c "SELECT count(*) FROM pg_proc WHERE proname='open_chat_image'")" == "1" ]] || { echo "FAIL: two versions of open_chat_image" >&2; exit 1; }

"${task_psql[@]}" <<'SQL'
-- a 新用户只有免费次数；b 免费次数用完有余额；c 用完没余额；d 余额被聊天占住；e 归属校验
INSERT INTO app_core.users(id) SELECT (u || '0000000-0000-4000-8000-000000000001')::uuid FROM unnest(ARRAY['a','b','c','d','e']) u;
INSERT INTO billing.user_wallets(user_id, main_credits)
  SELECT (u || '0000000-0000-4000-8000-000000000001')::uuid, m FROM (VALUES ('a',0),('b',100),('c',29),('d',100),('e',0)) v(u, m);
INSERT INTO experience.chat_sessions SELECT (u || '1000000-0000-4000-8000-000000000001')::uuid, (u || '0000000-0000-4000-8000-000000000001')::uuid FROM unnest(ARRAY['a','b','c','d','e']) u;
INSERT INTO experience.chat_history(id, user_id, session_id) SELECT (u || '200000' || n || '-0000-4000-8000-000000000001')::uuid, (u || '0000000-0000-4000-8000-000000000001')::uuid, (u || '1000000-0000-4000-8000-000000000001')::uuid
  FROM unnest(ARRAY['a','b','c','d','e']) u, generate_series(1, 6) n;
INSERT INTO billing.feature_free_trials(user_id, feature, reference_id, ordinal, status, consumed_at)
  SELECT (u || '0000000-0000-4000-8000-000000000001')::uuid, 'basic_image', u || n, n, 'consumed', now()
  FROM unnest(ARRAY['b','c','d']) u, generate_series(1, 3) n;
INSERT INTO billing.usage_charges(id, user_id, kind, status, reserved_main_credits)
  VALUES ('d9000000-0000-4000-8000-000000000001', 'd0000000-0000-4000-8000-000000000001', 'chat_text', 'reserved', 80);

CREATE FUNCTION pg_temp.open(u text, i int, n int, txt text DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT billing.open_chat_image((u||'300000'||i||'-0000-4000-8000-000000000001')::uuid, (u||'0000000-0000-4000-8000-000000000001')::uuid,
    (u||'1000000-0000-4000-8000-000000000001')::uuid, (u||'200000'||n||'-0000-4000-8000-000000000001')::uuid, txt, 30, '{"original_credits":30}', 3, 260) $$;
CREATE FUNCTION pg_temp.settle(u text, i int) RETURNS jsonb LANGUAGE sql AS $$
  SELECT billing.settle_chat_image((u||'300000'||i||'-0000-4000-8000-000000000001')::uuid, (u||'0000000-0000-4000-8000-000000000001')::uuid,
    'p/'||u||i||'.png', 960, 1280, 1, '{"rating":"general"}') $$;
CREATE FUNCTION pg_temp.fail(u text, i int, code text) RETURNS boolean LANGUAGE sql AS $$
  SELECT billing.fail_chat_image((u||'300000'||i||'-0000-4000-8000-000000000001')::uuid, (u||'0000000-0000-4000-8000-000000000001')::uuid, code, 2) $$;
CREATE FUNCTION pg_temp.main(u text) RETURNS numeric LANGUAGE sql AS $$ SELECT main_credits FROM billing.user_wallets WHERE user_id=(u||'0000000-0000-4000-8000-000000000001')::uuid $$;
CREATE FUNCTION pg_temp.trials(u text, s text) RETURNS bigint LANGUAGE sql AS $$ SELECT count(*) FROM billing.feature_free_trials WHERE user_id=(u||'0000000-0000-4000-8000-000000000001')::uuid AND status=s $$;

DO $t$
DECLARE r jsonb; c record; i record; l record; n int;
BEGIN
  -- a：免费受理 → 同一条连点被挡 → 出图用掉一次免费，不写流水
  r := pg_temp.open('a', 1, 1, ' 换正面特写 ');
  IF r->>'status' <> 'opened' OR r->>'billing_mode' <> 'free_trial' OR r #>> '{image,custom_text}' <> '换正面特写' THEN RAISE EXCEPTION 'a open %', r; END IF;
  IF pg_temp.open('a', 2, 1)->>'status' <> 'already_generating' THEN RAISE EXCEPTION 'a double tap'; END IF;
  IF pg_temp.trials('a','reserved') <> 1 THEN RAISE EXCEPTION 'a double tap leaked a trial'; END IF;
  r := pg_temp.settle('a', 1);
  IF r->>'status' <> 'free' THEN RAISE EXCEPTION 'a settle %', r; END IF;
  IF pg_temp.settle('a', 1)->>'status' <> 'already_settled' THEN RAISE EXCEPTION 'a settle replay'; END IF;
  IF pg_temp.fail('a', 1, 'late') THEN RAISE EXCEPTION 'late failure overwrote a ready image'; END IF;
  SELECT * INTO c FROM billing.usage_charges WHERE id='a3000001-0000-4000-8000-000000000001';
  IF c.status <> 'free' OR c.charged_credits <> 0 OR c.settled_at IS NULL OR c.quote #>> '{snapshot,free_trial_ordinal}' <> '1' THEN RAISE EXCEPTION 'a charge %', to_jsonb(c); END IF;
  SELECT * INTO i FROM experience.chat_reply_images WHERE id=c.id;
  IF i.status <> 'ready' OR i.width <> 960 OR i.prompt_snapshot->>'rating' <> 'general' THEN RAISE EXCEPTION 'a image %', to_jsonb(i); END IF;

  -- a：没画出来退免费次数；同一条能再画；并发 3 张封顶
  IF pg_temp.open('a', 2, 1)->>'status' <> 'opened' OR NOT pg_temp.fail('a', 2, 'chat_image_not_drawn') THEN RAISE EXCEPTION 'a fail'; END IF;
  IF pg_temp.trials('a','consumed') <> 1 OR pg_temp.trials('a','reserved') <> 0 THEN RAISE EXCEPTION 'a trial not returned'; END IF;
  IF pg_temp.settle('a', 2)->>'status' <> 'not_pending' THEN RAISE EXCEPTION 'failed image settled'; END IF;
  IF (SELECT status FROM billing.usage_charges WHERE id='a3000002-0000-4000-8000-000000000001') <> 'failed' THEN RAISE EXCEPTION 'a failed charge'; END IF;
  UPDATE billing.user_wallets SET main_credits=30 WHERE user_id='a0000000-0000-4000-8000-000000000001';
  FOR n IN 3..5 LOOP
    r := pg_temp.open('a', n, n - 1);
    IF r->>'status' <> 'opened' THEN RAISE EXCEPTION 'a parallel % %', n, r; END IF;
  END LOOP;
  IF r->>'billing_mode' <> 'paid' THEN RAISE EXCEPTION 'a fourth image should be paid %', r; END IF;
  IF pg_temp.open('a', 6, 5)->>'status' <> 'too_many' THEN RAISE EXCEPTION 'a pending cap'; END IF;
  -- 过期的在途任务在下次受理时收掉，并把免费次数还回来
  UPDATE experience.chat_reply_images SET created_at = now() - interval '10 minutes' WHERE user_id='a0000000-0000-4000-8000-000000000001' AND status='pending';
  r := pg_temp.open('a', 6, 5);
  IF r->>'status' <> 'opened' OR r->>'billing_mode' <> 'free_trial' THEN RAISE EXCEPTION 'a after stale %', r; END IF;
  SELECT count(*) INTO n FROM experience.chat_reply_images WHERE error_code='chat_image_stalled' AND status='failed';
  IF n <> 3 OR pg_temp.trials('a','reserved') <> 1 THEN RAISE EXCEPTION 'a stale cleanup %', n; END IF;
  IF pg_temp.main('a') <> 30 THEN RAISE EXCEPTION 'a was charged'; END IF;

  -- b：付费，扣一次，流水类型 image_generation，重复结算不再扣
  r := pg_temp.open('b', 1, 1);
  IF r->>'status' <> 'opened' OR r->>'billing_mode' <> 'paid' OR pg_temp.main('b') <> 100 THEN RAISE EXCEPTION 'b open %', r; END IF;
  r := pg_temp.settle('b', 1);
  IF r->>'status' <> 'charged' OR (r->>'charged_credits')::numeric <> 30 OR pg_temp.main('b') <> 70 THEN RAISE EXCEPTION 'b settle %', r; END IF;
  PERFORM pg_temp.settle('b', 1);
  SELECT count(*) INTO n FROM billing.wallet_ledger WHERE user_id='b0000000-0000-4000-8000-000000000001';
  SELECT * INTO l FROM billing.wallet_ledger WHERE user_id='b0000000-0000-4000-8000-000000000001';
  SELECT * INTO c FROM billing.usage_charges WHERE id='b3000001-0000-4000-8000-000000000001';
  IF n <> 1 OR l.entry_type <> 'image_generation' OR l.amount <> -30 OR c.debit_ledger_id <> l.id OR c.charged_credits <> 30 OR c.status <> 'charged' THEN
    RAISE EXCEPTION 'b ledger % % %', n, to_jsonb(l), to_jsonb(c);
  END IF;
  -- b：边画边聊把钱花掉了 → 不出图、不扣费
  IF pg_temp.open('b', 2, 2)->>'status' <> 'opened' THEN RAISE EXCEPTION 'b second'; END IF;
  UPDATE billing.user_wallets SET main_credits=10 WHERE user_id='b0000000-0000-4000-8000-000000000001';
  IF pg_temp.settle('b', 2)->>'status' <> 'insufficient' OR pg_temp.main('b') <> 10 THEN RAISE EXCEPTION 'b spent elsewhere'; END IF;
  SELECT * INTO i FROM experience.chat_reply_images WHERE id='b3000002-0000-4000-8000-000000000001';
  IF i.status <> 'failed' OR i.error_code <> 'chat_image_insufficient_balance' OR i.storage_path IS NOT NULL THEN RAISE EXCEPTION 'b image %', to_jsonb(i); END IF;
  IF (SELECT status FROM billing.usage_charges WHERE id=i.id) <> 'failed' THEN RAISE EXCEPTION 'b charge not closed'; END IF;

  -- c：受理就挡，不留任何行
  r := pg_temp.open('c', 1, 1);
  IF r->>'status' <> 'insufficient' OR (r->>'available')::numeric <> 29 OR (r->>'required')::numeric <> 30 THEN RAISE EXCEPTION 'c %', r; END IF;
  IF EXISTS (SELECT 1 FROM experience.chat_reply_images WHERE user_id='c0000000-0000-4000-8000-000000000001')
     OR EXISTS (SELECT 1 FROM billing.usage_charges WHERE user_id='c0000000-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'c wrote rows'; END IF;

  -- d：100 里 80 被正在进行的聊天占住，算不够，占住的部分不动
  r := pg_temp.open('d', 1, 1);
  IF r->>'status' <> 'insufficient' OR (r->>'available')::numeric <> 20 THEN RAISE EXCEPTION 'd %', r; END IF;

  -- e：不是自己的消息、坏金额
  BEGIN
    PERFORM billing.open_chat_image(gen_random_uuid(), 'e0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000003-0000-4000-8000-000000000001', NULL, 30, '{}', 3, 260);
    RAISE EXCEPTION 'foreign message accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM billing.open_chat_image(gen_random_uuid(), 'e0000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'e2000001-0000-4000-8000-000000000001', NULL, 1.5, '{}', 3, 260);
    RAISE EXCEPTION 'fractional price accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL; END;
  BEGIN
    PERFORM billing.settle_chat_image('b3000001-0000-4000-8000-000000000001', 'e0000000-0000-4000-8000-000000000001', 'x', 1, 1, 1, '{}');
    RAISE EXCEPTION 'foreign settle accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    INSERT INTO billing.usage_charges(id, user_id, kind, status) VALUES (gen_random_uuid(), 'e0000000-0000-4000-8000-000000000001', 'bogus', 'quoted');
    RAISE EXCEPTION 'bogus kind accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;

  -- 从哪张改：同一条回复里画好的才行；别条回复的、没画好的都不受理，也不留行、不占免费次数
  SELECT count(*) INTO n FROM experience.chat_reply_images;
  FOREACH r IN ARRAY ARRAY[
    billing.open_chat_image(gen_random_uuid(), 'b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000003-0000-4000-8000-000000000001', '换全身', 30, '{}', 3, 260, 'b3000001-0000-4000-8000-000000000001'),
    billing.open_chat_image(gen_random_uuid(), 'b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000002-0000-4000-8000-000000000001', '换全身', 30, '{}', 3, 260, 'b3000002-0000-4000-8000-000000000001')
  ] LOOP
    IF r->>'status' <> 'bad_base' THEN RAISE EXCEPTION 'bad base accepted %', r; END IF;
  END LOOP;
  IF n <> (SELECT count(*) FROM experience.chat_reply_images) THEN RAISE EXCEPTION 'bad base wrote a row'; END IF;
  UPDATE billing.user_wallets SET main_credits=100 WHERE user_id='b0000000-0000-4000-8000-000000000001';
  r := billing.open_chat_image('b3000008-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001', 'b2000001-0000-4000-8000-000000000001', '换全身', 30, '{}', 3, 260, 'b3000001-0000-4000-8000-000000000001');
  IF r->>'status' <> 'opened' OR r #>> '{image,base_image_id}' <> 'b3000001-0000-4000-8000-000000000001' THEN RAISE EXCEPTION 'base %', r; END IF;

  -- 删消息带走图片行，计费记录留着
  DELETE FROM experience.chat_history WHERE id='b2000001-0000-4000-8000-000000000001';
  IF EXISTS (SELECT 1 FROM experience.chat_reply_images WHERE id='b3000001-0000-4000-8000-000000000001')
     OR NOT EXISTS (SELECT 1 FROM billing.usage_charges WHERE id='b3000001-0000-4000-8000-000000000001') THEN RAISE EXCEPTION 'cascade'; END IF;
END;
$t$;
SQL

# 两个连接同时给同一条回复下单：只受理一张，只占一次免费。
open_e() { echo "SELECT billing.open_chat_image('e300000$1-0000-4000-8000-000000000001','e0000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','e2000001-0000-4000-8000-000000000001',NULL,30,'{}',3,260)->>'status';"; }
{ echo "BEGIN;"; open_e 1; echo "SELECT pg_sleep(2); COMMIT;"; } | "${task_psql[@]}" -At >"$task_temp/race1.txt" &
race1=$!
sleep 0.7
open_e 2 | "${task_psql[@]}" -At >"$task_temp/race2.txt"
wait "$race1"
grep -qx opened "$task_temp/race1.txt" || { echo "FAIL: race first $(cat "$task_temp/race1.txt")" >&2; exit 1; }
grep -qx already_generating "$task_temp/race2.txt" || { echo "FAIL: race second $(cat "$task_temp/race2.txt")" >&2; exit 1; }
[[ "$("${task_psql[@]}" -At -c "SELECT count(*) FROM billing.feature_free_trials WHERE user_id='e0000000-0000-4000-8000-000000000001'")" == "1" ]] || { echo "FAIL: race reserved twice" >&2; exit 1; }

# 两个连接同时结算同一张付费图：只扣一次。
"${task_psql[@]}" >/dev/null <<'SQL'
UPDATE billing.user_wallets SET main_credits=100 WHERE user_id='c0000000-0000-4000-8000-000000000001';
SELECT billing.open_chat_image('c3000009-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','c1000000-0000-4000-8000-000000000001','c2000001-0000-4000-8000-000000000001',NULL,30,'{}',3,260);
SQL
settle_c="SELECT billing.settle_chat_image('c3000009-0000-4000-8000-000000000001','c0000000-0000-4000-8000-000000000001','p.png',960,1280,1,'{}')->>'status';"
{ echo "BEGIN;"; echo "$settle_c"; echo "SELECT pg_sleep(2); COMMIT;"; } | "${task_psql[@]}" -At >"$task_temp/s1.txt" &
race2=$!
sleep 0.7
echo "$settle_c" | "${task_psql[@]}" -At >"$task_temp/s2.txt"
wait "$race2"
grep -qx charged "$task_temp/s1.txt" && grep -qx already_settled "$task_temp/s2.txt" || { echo "FAIL: settle race $(cat "$task_temp/s1.txt" "$task_temp/s2.txt")" >&2; exit 1; }
[[ "$("${task_psql[@]}" -At -c "SELECT main_credits FROM billing.user_wallets WHERE user_id='c0000000-0000-4000-8000-000000000001'")" == "70.0" ]] || { echo "FAIL: settle race charged twice" >&2; exit 1; }

echo "chat reply images migration: OK"
