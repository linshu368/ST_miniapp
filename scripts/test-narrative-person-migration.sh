#!/usr/bin/env bash
# 20261202_narrative_person.sql on disposable PG17.
# Disposable container only (--network none). No remote URI or user data.
# Builds the production shape (2026-12-02) of app_core.users / app_core.user_preferences and a minimal
# admin validator stand-in carrying the production drive_mode_options anchor, applies the migration twice,
# and checks columns, constraints, backfill rules and the validator branch.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-narrative-person-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" <<'SQL'
CREATE SCHEMA app_core;
CREATE SCHEMA admin;
CREATE TABLE app_core.users (
  id uuid PRIMARY KEY,
  display_name text,
  tg_first_name text,
  tg_username text
);
CREATE TABLE app_core.user_preferences (
  user_id uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  pref_word_count text,
  pref_show_options boolean NOT NULL DEFAULT true,
  pref_custom_instructions text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  selected_model_id text,
  pref_drive_mode text CHECK (pref_drive_mode IS NULL OR pref_drive_mode ~ '^[a-z][a-z0-9-]{0,31}$')
);
CREATE TABLE admin.managed_config_keys (
  config_key text PRIMARY KEY,
  managed_via text NOT NULL,
  retired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.managed_config_keys (config_key, managed_via) VALUES
  ('drive_mode_options', 'operations_config'), ('system_instructions', 'operations_config');
CREATE FUNCTION admin.is_managed_config_key(p_key text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM admin.managed_config_keys WHERE config_key = p_key AND retired_at IS NULL) $$;
CREATE OR REPLACE FUNCTION admin.validate_managed_config_value(p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF admin.is_managed_config_key(p_config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config key is not managed by admin: %', p_config_key USING ERRCODE = '22023';
  END IF;

  CASE p_config_key
    WHEN 'drive_mode_options' THEN
      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
         OR jsonb_typeof(p_value -> 'modes') IS DISTINCT FROM 'array'
         OR jsonb_typeof(p_value -> 'default_mode_id') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'drive mode options require a JSON object with modes and default_mode_id'
          USING ERRCODE = '22023';
      END IF;

    WHEN 'system_instructions' THEN
      IF p_value IS NOT NULL OR p_text_value IS NULL THEN
        RAISE EXCEPTION 'system_instructions must store nonempty markdown in text_value only'
          USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key
        USING ERRCODE = '22023';
  END CASE;
END;
$function$;

-- 样本：a 昵称≠TG 名 → 回填；b 昵称=TG 名 → 不动；c 没昵称 → 不动；
-- d 没 first_name，昵称=username → 不动；e 昵称带空白且≠TG 名 → 回填 trim 后的值；f 已有故事名字（重跑场景）→ 不覆盖
INSERT INTO app_core.users VALUES
  ('00000000-0000-0000-0000-00000000000a', '小鱼', 'gfhg', 'gfhg_1'),
  ('00000000-0000-0000-0000-00000000000b', 'Peijia', ' Peijia ', NULL),
  ('00000000-0000-0000-0000-00000000000c', NULL, 'M', NULL),
  ('00000000-0000-0000-0000-00000000000d', 'luna', NULL, 'luna'),
  ('00000000-0000-0000-0000-00000000000e', '  阿轩  ', 'M', NULL),
  ('00000000-0000-0000-0000-00000000000f', '昵称', 'M', NULL);
INSERT INTO app_core.user_preferences (user_id) SELECT id FROM app_core.users;
SQL

mig="$task_root/packages/shared/migrations/20261202_narrative_person.sql"
# 第一遍之前先给 f 一个已有故事名字不行（列还不存在）；第一遍后再模拟用户改名，第二遍验证不覆盖。
"${psql_run[@]}" < "$mig"
"${psql_run[@]}" -c "UPDATE app_core.user_preferences SET pref_story_name = '自己改的' WHERE user_id = '00000000-0000-0000-0000-00000000000f';"
"${psql_run[@]}" -c "UPDATE app_core.user_preferences SET pref_story_name = NULL WHERE user_id = '00000000-0000-0000-0000-00000000000a';"
"${psql_run[@]}" < "$mig"

"${psql_run[@]}" <<'SQL'
DO $check$
DECLARE
  v_got text;
BEGIN
  -- a 在第二遍被重新回填（用户清空后重跑会回填：迁移账本正常不会重跑，记录为已知行为）
  SELECT string_agg(right(user_id::text, 1) || '=' || coalesce(pref_story_name, '∅'), ',' ORDER BY user_id)
    INTO v_got FROM app_core.user_preferences;
  IF v_got <> 'a=小鱼,b=∅,c=∅,d=∅,e=阿轩,f=自己改的' THEN
    RAISE EXCEPTION 'unexpected backfill: %', v_got;
  END IF;

  -- 约束
  BEGIN
    UPDATE app_core.user_preferences SET pref_narrative_person = 'First' WHERE user_id = '00000000-0000-0000-0000-00000000000c';
    RAISE EXCEPTION 'bad person id accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE app_core.user_preferences SET pref_narrative_person = 'third' WHERE user_id = '00000000-0000-0000-0000-00000000000c';
  BEGIN
    UPDATE app_core.user_preferences SET pref_story_name = ' 空白 ' WHERE user_id = '00000000-0000-0000-0000-00000000000c';
    RAISE EXCEPTION 'untrimmed name accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE app_core.user_preferences SET pref_story_name = '' WHERE user_id = '00000000-0000-0000-0000-00000000000c';
    RAISE EXCEPTION 'empty name accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  BEGIN
    UPDATE app_core.user_preferences SET pref_story_name = repeat('名', 17) WHERE user_id = '00000000-0000-0000-0000-00000000000c';
    RAISE EXCEPTION '17-char name accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  UPDATE app_core.user_preferences SET pref_story_name = repeat('名', 16) WHERE user_id = '00000000-0000-0000-0000-00000000000c';

  -- 校验分支只加了一次
  SELECT pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure) INTO v_got;
  IF (length(v_got) - length(replace(v_got, 'WHEN ''narrative_person_config''', ''))) / length('WHEN ''narrative_person_config''') <> 1 THEN
    RAISE EXCEPTION 'validator branch count is not 1';
  END IF;
  IF (SELECT count(*) FROM admin.managed_config_keys WHERE config_key = 'narrative_person_config') <> 1 THEN
    RAISE EXCEPTION 'managed key missing';
  END IF;
END
$check$;
SELECT 'narrative person migration: OK' AS result;
SQL
