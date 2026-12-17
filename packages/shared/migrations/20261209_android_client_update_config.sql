-- domain: admin + app_core
-- Android 侧载客户端双层更新清单托管配置（android_client_update_config）：
--   1. 复用 app_core.runtime_config（性质 C 配置，不建新表），在 admin.managed_config_keys 登记一行。
--   2. 新建具名校验函数 admin.validate_android_client_update_config(jsonb)，并在
--      admin.validate_managed_config_value(text, jsonb, text) 原地追加单 WHEN 分支调用该函数（禁止包装链）。
--   3. 迁移不预写业务值；未配置时 Backend GET /api/client-update/android 安全降级返回 enabled=false。
--
-- 发布顺序：测试库单文件验证 → 生产库单文件执行 → 部署 Backend / Admin / CLI → 运营发布配置。
-- 重跑幂等：managed_config_keys ON CONFLICT DO NOTHING；校验函数 CREATE OR REPLACE；分支已存在则跳过。
-- 回滚（forward-fix 优先）：运营台 / pnpm admin 将 android_client_update_config.enabled 设为 false 或回滚版本。
--   确需退役 key（先回退后端消费者）：
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'android_client_update_config';
--   DELETE FROM app_core.runtime_config WHERE key = 'android_client_update_config';
--   校验分支与具名校验函数留着无害（key 退役后不会再被调用）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. 登记托管 key
INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES (
  'android_client_update_config',
  'operations_config',
  'Android 客户端 OTA 热更新与 APK 壳升级清单（多源 HTTPS 下载地址、SHA-256、强制升级与回滚）'
)
ON CONFLICT (config_key) DO NOTHING;

-- 2. 具名校验函数（CONTRACT §3.4：校验超十几行拆为具名函数，不在分支内堆砌）
CREATE OR REPLACE FUNCTION admin.validate_android_client_update_config(p_value jsonb)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  v_ota jsonb;
  v_shell jsonb;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'android_client_update_config requires object with boolean enabled'
      USING ERRCODE = '22023';
  END IF;

  v_ota := p_value -> 'ota';
  IF v_ota IS NOT NULL AND jsonb_typeof(v_ota) <> 'null' THEN
    IF jsonb_typeof(v_ota) <> 'object'
       OR jsonb_typeof(v_ota -> 'bundle_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_ota -> 'min_shell_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_ota -> 'sha256') IS DISTINCT FROM 'string'
       OR (v_ota ->> 'sha256') !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(v_ota -> 'size_bytes') IS DISTINCT FROM 'number'
       OR (v_ota ->> 'size_bytes')::bigint <= 0
       OR (v_ota ->> 'size_bytes')::bigint > 52428800
       OR jsonb_typeof(v_ota -> 'urls') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_ota -> 'urls') NOT BETWEEN 1 AND 4
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements_text(v_ota -> 'urls') AS u(url)
         WHERE url !~ '^https://[^/\s@]+/.+'
       ) THEN
      RAISE EXCEPTION 'android_client_update_config.ota has invalid release shape'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_shell := p_value -> 'shell';
  IF v_shell IS NOT NULL AND jsonb_typeof(v_shell) <> 'null' THEN
    IF jsonb_typeof(v_shell) <> 'object'
       OR jsonb_typeof(v_shell -> 'latest_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_shell -> 'min_supported_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_shell -> 'sha256') IS DISTINCT FROM 'string'
       OR (v_shell ->> 'sha256') !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(v_shell -> 'size_bytes') IS DISTINCT FROM 'number'
       OR (v_shell ->> 'size_bytes')::bigint <= 0
       OR (v_shell ->> 'size_bytes')::bigint > 157286400
       OR jsonb_typeof(v_shell -> 'urls') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_shell -> 'urls') NOT BETWEEN 1 AND 4
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements_text(v_shell -> 'urls') AS u(url)
         WHERE url !~ '^https://[^/\s@]+/.+'
       ) THEN
      RAISE EXCEPTION 'android_client_update_config.shell has invalid release shape'
        USING ERRCODE = '22023';
    END IF;
  END IF;
END;
$$;

-- 3. 原地向 admin.validate_managed_config_value 追加单 WHEN 分支
DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''drive_mode_options'' THEN';
  v_branch constant text := E'\n    WHEN ''android_client_update_config'' THEN'
    || E'\n      IF p_text_value IS NOT NULL THEN'
    || E'\n        RAISE EXCEPTION ''android_client_update_config does not accept text_value'' USING ERRCODE = ''22023'';'
    || E'\n      END IF;'
    || E'\n      PERFORM admin.validate_android_client_update_config(p_value);'
    || E'\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''android_client_update_config''' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'android_client_update_config: expected exactly one drive_mode_options branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || substr(v_anchor, 2));
END
$branch$;

-- 4. 事务内正反例验证
DO $verify$
DECLARE
  v_sha constant text := repeat('a', 64);
  v_good_ota constant jsonb := jsonb_build_object(
    'bundle_version', '2026.12.09.1',
    'min_shell_version', '1.0.0',
    'sha256', v_sha,
    'size_bytes', 1048576,
    'urls', jsonb_build_array('https://dl.themijing.com/android/ota/prod/2026.12.09.1.zip'),
    'mandatory', false,
    'release_notes', '修复若干体验问题'
  );
  v_bad jsonb[];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value(
    'android_client_update_config',
    jsonb_build_object('enabled', false, 'ota', NULL, 'shell', NULL),
    NULL
  );
  PERFORM admin.validate_managed_config_value(
    'android_client_update_config',
    jsonb_build_object('enabled', true, 'ota', v_good_ota, 'shell', NULL),
    NULL
  );

  BEGIN
    PERFORM admin.validate_managed_config_value('android_client_update_config', NULL, 'text');
    RAISE EXCEPTION 'android_client_update_config: text value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  v_bad := ARRAY[
    '{}'::jsonb,
    '{"enabled":"true","ota":null,"shell":null}'::jsonb,
    jsonb_build_object('enabled', true, 'ota', jsonb_set(v_good_ota, '{urls}', '["http://dl.themijing.com/a.zip"]'), 'shell', NULL),
    jsonb_build_object('enabled', true, 'ota', jsonb_set(v_good_ota, '{sha256}', '"bad"'), 'shell', NULL),
    jsonb_build_object('enabled', true, 'ota', jsonb_set(v_good_ota, '{size_bytes}', '0'), 'shell', NULL)
  ];
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('android_client_update_config', v_item, NULL);
      RAISE EXCEPTION 'android_client_update_config: invalid value accepted: %', v_item;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
END
$verify$;

COMMIT;

