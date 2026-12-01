#!/usr/bin/env bash
# Disposable PG17 only. No remote URI, host ports or real user data.
# Verifies 20261130_novels.sql: 建表与约束、权限（anon/authenticated 无权，service_role 只读）、
# import_novel 幂等（同指纹只改元数据、换指纹替换正文、下架状态保留、非法输入 22023）、
# 级联删除、novel_feed_config 校验分支（迁移自带核对）、整文件重跑。
# 依赖对象用最小替身：app_core.users、features schema、Supabase 三个 API 角色、managed key 登记表与校验函数
# （与生产同样的分发结构与锚点缩进；生产锚点 2026-11-30 只读实测恰好一处）。
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-novels-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] &&
    docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
task_psql=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${task_psql[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA app_core; CREATE SCHEMA features; CREATE SCHEMA admin;
GRANT USAGE ON SCHEMA app_core, features TO anon, authenticated, service_role;
-- 模拟 Supabase 的宽泛默认授权，验证迁移会收回
ALTER DEFAULT PRIVILEGES IN SCHEMA app_core GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA features GRANT ALL ON TABLES TO anon, authenticated, service_role;
CREATE TABLE app_core.users (id uuid PRIMARY KEY DEFAULT gen_random_uuid());
INSERT INTO app_core.users (id) VALUES ('00000000-0000-4000-8000-000000000001');
CREATE TABLE admin.managed_config_keys (
  config_key text PRIMARY KEY, managed_via text NOT NULL, retired_at timestamptz, note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.managed_config_keys(config_key, managed_via) VALUES ('status_memory_model_config', 'operations_config');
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
    WHEN 'status_memory_model_config' THEN
      IF p_value IS NULL THEN
        RAISE EXCEPTION 'status memory model config requires a value' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key
        USING ERRCODE = '22023';
  END CASE;
END;
$function$;
SQL

migration="$task_root/packages/shared/migrations/20261130_novels.sql"
"${task_psql[@]}" < "$migration" >/dev/null
"${task_psql[@]}" < "$migration" >/dev/null # 重跑：IF NOT EXISTS / 分支已加过都跳过

"${task_psql[@]}" <<'SQL'
DO $t$
DECLARE
  v_id uuid; v_id2 uuid; v_def text; v_xmin xid; v_xmin2 xid;
  sha_a constant text := repeat('a', 64);
  sha_b constant text := repeat('b', 64);
BEGIN
  -- 新导入
  v_id := app_core.import_novel('job-1', '原始【标签】书名', ' 书名 ', '前一百字', ARRAY['古风','纯爱'], 999, sha_a,
                                ARRAY[repeat('甲', 10000), '乙乙']);
  IF (SELECT chapter_count FROM app_core.novels WHERE id = v_id) <> 2
     OR (SELECT char_count FROM app_core.novels WHERE id = v_id) <> 10002
     OR (SELECT title FROM app_core.novels WHERE id = v_id) <> '书名'
     OR (SELECT status FROM app_core.novels WHERE id = v_id) <> 'listed'
     OR (SELECT array_agg(chapter_no ORDER BY chapter_no) FROM app_core.novel_chapters WHERE novel_id = v_id) <> ARRAY[1,2] THEN
    RAISE EXCEPTION 'new import shape wrong';
  END IF;
  SELECT xmin INTO v_xmin FROM app_core.novel_chapters WHERE novel_id = v_id AND chapter_no = 1;

  -- 下架后同指纹重导：只改元数据，正文行不动，状态保留 hidden
  UPDATE app_core.novels SET status = 'hidden' WHERE id = v_id;
  v_id2 := app_core.import_novel('job-1', '原始【标签】书名', '新书名', '前一百字', ARRAY['古风'], 998, sha_a,
                                 ARRAY[repeat('甲', 10000), '乙乙']);
  SELECT xmin INTO v_xmin2 FROM app_core.novel_chapters WHERE novel_id = v_id AND chapter_no = 1;
  IF v_id2 <> v_id OR v_xmin2 <> v_xmin
     OR (SELECT title FROM app_core.novels WHERE id = v_id) <> '新书名'
     OR (SELECT status FROM app_core.novels WHERE id = v_id) <> 'hidden' THEN
    RAISE EXCEPTION 'same-fingerprint reimport must keep chapters and status';
  END IF;

  -- 换指纹：正文替换为三章
  PERFORM app_core.import_novel('job-1', '原始', '新书名', '前一百字', ARRAY[]::text[], 998, sha_b, ARRAY['一','二','三']);
  IF (SELECT count(*) FROM app_core.novel_chapters WHERE novel_id = v_id) <> 3
     OR (SELECT chapter_count FROM app_core.novels WHERE id = v_id) <> 3
     OR (SELECT char_count FROM app_core.novels WHERE id = v_id) <> 3 THEN
    RAISE EXCEPTION 'changed fingerprint must replace chapters';
  END IF;

  -- 非法输入一律 22023
  BEGIN PERFORM app_core.import_novel('job-2','t','t','s',ARRAY[]::text[],1,sha_a,ARRAY[repeat('x',10001)]);
    RAISE EXCEPTION 'oversized chapter accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN PERFORM app_core.import_novel('job-2','t','t','s',ARRAY[]::text[],1,sha_a,ARRAY[]::text[]);
    RAISE EXCEPTION 'empty chapters accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN PERFORM app_core.import_novel('job-2','t','t','s',ARRAY[]::text[],1,sha_a,ARRAY['ok','']);
    RAISE EXCEPTION 'blank chapter accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;
  BEGIN PERFORM app_core.import_novel('job-2','t','t','s',ARRAY[NULL]::text[],1,sha_a,ARRAY['ok']);
    RAISE EXCEPTION 'null tag accepted'; EXCEPTION WHEN sqlstate '22023' THEN NULL; END;

  -- 喜欢 / 进度约束与级联
  INSERT INTO features.novel_likes (novel_id, user_id) VALUES (v_id, '00000000-0000-4000-8000-000000000001');
  INSERT INTO features.novel_reading_progress (user_id, novel_id, chapter_no, position)
  VALUES ('00000000-0000-4000-8000-000000000001', v_id, 2, 0.5);
  BEGIN
    UPDATE features.novel_reading_progress SET position = 1.5;
    RAISE EXCEPTION 'position > 1 accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  DELETE FROM app_core.novels WHERE id = v_id;
  IF EXISTS (SELECT 1 FROM app_core.novel_chapters) OR EXISTS (SELECT 1 FROM features.novel_likes)
     OR EXISTS (SELECT 1 FROM features.novel_reading_progress) THEN
    RAISE EXCEPTION 'cascade delete failed';
  END IF;

  -- 托管 key 登记一次、分支恰好一处、原分支仍生效
  v_def := pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure);
  IF (SELECT count(*) FROM admin.managed_config_keys WHERE config_key = 'novel_feed_config') <> 1
     OR (length(v_def) - length(replace(v_def, 'WHEN ''novel_feed_config'' THEN', ''))) / length('WHEN ''novel_feed_config'' THEN') <> 1 THEN
    RAISE EXCEPTION 'novel_feed_config branch not registered exactly once';
  END IF;
  PERFORM admin.validate_managed_config_value('status_memory_model_config', '{}'::jsonb, NULL);
END
$t$;

-- 权限：API 角色无写权、anon/authenticated 不可读、不可执行导入
DO $acl$
BEGIN
  IF has_table_privilege('anon', 'app_core.novels', 'SELECT') OR has_table_privilege('authenticated', 'app_core.novel_chapters', 'SELECT')
     OR has_table_privilege('anon', 'features.novel_likes', 'SELECT') OR has_table_privilege('authenticated', 'features.novel_reading_progress', 'INSERT')
     OR has_table_privilege('service_role', 'app_core.novels', 'INSERT') OR has_table_privilege('service_role', 'features.novel_likes', 'DELETE')
     OR NOT has_table_privilege('service_role', 'app_core.novels', 'SELECT')
     OR has_function_privilege('anon', 'app_core.import_novel(text,text,text,text,text[],integer,text,text[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'app_core.import_novel(text,text,text,text,text[],integer,text,text[])', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'app_core.import_novel(text,text,text,text,text[],integer,text,text[])', 'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected privileges';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE (n.nspname, c.relname) IN (('app_core','novels'),('app_core','novel_chapters'),('features','novel_likes'),('features','novel_reading_progress'))
               AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'RLS not enabled';
  END IF;
END
$acl$;
SQL

echo "OK: 20261130_novels.sql verified on disposable PG17"
