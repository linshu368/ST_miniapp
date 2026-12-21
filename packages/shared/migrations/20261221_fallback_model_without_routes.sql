-- Domain: admin（运营托管配置校验）
--
-- 模型目录的全局兜底型号（fallback_model_id）可以不配专用优先供应商（fallback_provider_routes）。
-- 没配时，后端按「模型供应商路由」里该模型自己的规则发，兜底和它作首发时的请求一致（PR #1691）。
-- 配了的仍按原规则校验：正好两个、不重复、标识合法。
-- 只改 admin.validate_model_catalog_first_token：读现行定义，锚点必须恰好一处，对不上就拒绝执行；已改过的跳过。
--
-- 前置：20261102_fallback_provider_priority.sql；后端已含 PR #1691。
-- 执行：TEST → 生产（需确认），之后再发布目录配置。无锁表、无数据变更。
-- 回滚：先把目录兜底型号改回配有供应商的型号，再另写迁移，把下面的 v_new_* 换回 v_old_*。
-- 验证：文件末尾自带断言，不通过则整个事务回滚。
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_model_catalog_first_token(jsonb)'::regprocedure;
  v_old_declare constant text := E'    matched boolean := false;\n';
  v_old_check constant text :=
    E'      matched := matched OR lower(model_id) = lower(selected_model);\n'
    || E'    END LOOP;\n'
    || E'    IF NOT matched AND selected_model <> ''deepseek/deepseek-v4.1-flash-1017'' THEN\n'
    || E'      RAISE EXCEPTION ''configure two preferred providers for the selected fallback model'' USING ERRCODE=''22023'';\n'
    || E'    END IF;\n';
  v_old_selected constant text :=
    E'    selected_model text := COALESCE(p_value->>''fallback_model_id'', ''deepseek/deepseek-v4.1-flash-1017'');\n';
  v_new_check constant text :=
    E'    END LOOP;\n'
    || E'    -- fallback-provider-pairs-optional: 兜底型号没配供应商时，按它自己的路由规则发。\n';
  v_anchor text;
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position(v_new_check IN v_def) > 0 THEN
    RETURN;
  END IF;
  FOREACH v_anchor IN ARRAY ARRAY[v_old_declare, v_old_selected, v_old_check] LOOP
    v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'fallback validator: expected exactly one anchor, found %; refusing to rewrite: %',
        v_hits, v_anchor;
    END IF;
  END LOOP;
  v_def := replace(v_def, v_old_declare, '');
  v_def := replace(v_def, v_old_selected, '');
  EXECUTE replace(v_def, v_old_check, v_new_check);
END
$patch$;

DO $verify$
DECLARE
  v_invalid jsonb;
BEGIN
  -- 新放开的：兜底型号没有供应商条目，或只有别的型号的条目
  PERFORM admin.validate_model_catalog_first_token('{"fallback_model_id":"vendor/new"}');
  PERFORM admin.validate_model_catalog_first_token(
    '{"fallback_model_id":"vendor/new","fallback_provider_routes":[{"model_id":"vendor/other","preferred_providers":["a","b"]}]}'
  );
  -- 原来就允许的
  PERFORM admin.validate_model_catalog_first_token('{"fallback_model_id":"deepseek/deepseek-v4.1-flash-1017"}');
  PERFORM admin.validate_model_catalog_first_token(
    '{"fallback_model_id":"vendor/new","fallback_provider_routes":[{"model_id":"vendor/new","preferred_providers":["a","b"]}]}'
  );
  -- 仍要拒绝的
  FOREACH v_invalid IN ARRAY ARRAY[
    '{"fallback_model_id":"not-a-model-id"}'::jsonb,
    '{"fallback_provider_routes":null}',
    '{"fallback_provider_routes":[{"model_id":"vendor/new","preferred_providers":["a"]}]}',
    '{"fallback_provider_routes":[{"model_id":"vendor/new","preferred_providers":["a","A"]}]}',
    '{"fallback_provider_routes":[{"model_id":"vendor/new","preferred_providers":["a",null]}]}',
    '{"fallback_provider_routes":[{"model_id":"vendor/new","preferred_providers":["a","b"]},{"model_id":"vendor/new","preferred_providers":["c","d"]}]}',
    '{"first_token_deadline_ms":2000,"fallback_timeout_ms":2000}'
  ] LOOP
    BEGIN
      PERFORM admin.validate_model_catalog_first_token(v_invalid);
    EXCEPTION WHEN sqlstate '22023' THEN
      CONTINUE;
    END;
    RAISE EXCEPTION 'fallback validator: invalid configuration accepted: %', v_invalid;
  END LOOP;
END
$verify$;

COMMIT;
