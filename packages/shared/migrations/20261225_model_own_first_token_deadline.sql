-- Domain: admin（运营托管配置校验）
--
-- 模型目录里，单个付费模型的首字窗口（first_token_timeout_ms）改为和它自己的总等待上限
-- （models[].first_token_deadline_ms）比；没单独配时仍和目录全局上限比。
-- 之前只认全局上限，模型就算单独配了更长的总上限，首字窗口也放不到全局值以上；
-- 后端、前端和 shared 的 firstTokenWindowIssues 早已按模型自己的上限执行，这里补齐到同一口径：
-- 单独配的上限须为 1–110000 的整数，且长于兜底预留时间。
-- 只改 admin.validate_model_catalog_first_token：读现行定义，锚点必须恰好一处，对不上就拒绝执行；已改过的跳过。
--
-- 前置：20261221_fallback_model_without_routes.sql。不依赖后端发布。
-- 权限：CREATE OR REPLACE 保留原有 owner 和授权（service_role），不新增。
-- 执行：TEST → 生产（需确认），之后再发布目录配置。无锁表、无数据变更。
-- 回滚：先把首字窗口不低于全局上限的模型改回来，再另写迁移，把下面的 v_new_* 换回 v_old_*。
-- 验证：文件末尾自带断言，不通过则整个事务回滚。
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_model_catalog_first_token(jsonb)'::regprocedure;
  v_old_declare constant text := E'v_model jsonb; v_wait numeric;\n';
  v_new_declare constant text := E'v_model jsonb; v_wait numeric; v_model_deadline numeric;\n';
  v_old_check constant text :=
    E'      IF v_wait <= 0 OR v_wait <> trunc(v_wait) OR v_wait >= v_deadline THEN\n'
    || E'        RAISE EXCEPTION ''model first-token wait must be positive and below the global deadline'' USING ERRCODE=''22023'';\n'
    || E'      END IF;\n';
  v_new_check constant text :=
    E'      -- model-own-first-token-deadline: 模型单独配了总上限就按它比，否则按全局上限。\n'
    || E'      v_model_deadline := v_deadline;\n'
    || E'      IF v_model ? ''first_token_deadline_ms'' THEN\n'
    || E'        IF jsonb_typeof(v_model->''first_token_deadline_ms'') IS DISTINCT FROM ''number'' THEN\n'
    || E'          RAISE EXCEPTION ''model first_token_deadline_ms must be an integer'' USING ERRCODE=''22023'';\n'
    || E'        END IF;\n'
    || E'        v_model_deadline := (v_model->>''first_token_deadline_ms'')::numeric;\n'
    || E'        IF v_model_deadline > 110000 OR v_model_deadline <> trunc(v_model_deadline)\n'
    || E'           OR v_model_deadline <= v_fallback_wait THEN\n'
    || E'          RAISE EXCEPTION ''model total deadline must be an integer above the fallback wait and at most 110000'' USING ERRCODE=''22023'';\n'
    || E'        END IF;\n'
    || E'      END IF;\n'
    || E'      IF v_wait <= 0 OR v_wait <> trunc(v_wait) OR v_wait >= v_model_deadline THEN\n'
    || E'        RAISE EXCEPTION ''model first-token wait must be positive and below its total deadline'' USING ERRCODE=''22023'';\n'
    || E'      END IF;\n';
  v_anchor text;
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position(v_new_check IN v_def) > 0 THEN
    RETURN;
  END IF;
  FOREACH v_anchor IN ARRAY ARRAY[v_old_declare, v_old_check] LOOP
    v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'first-token validator: expected exactly one anchor, found %; refusing to rewrite: %',
        v_hits, v_anchor;
    END IF;
  END LOOP;
  EXECUTE replace(replace(v_def, v_old_declare, v_new_declare), v_old_check, v_new_check);
END
$patch$;

DO $verify$
DECLARE
  v_models jsonb;
  v_base constant jsonb := '{"first_token_deadline_ms":6500,"fallback_timeout_ms":3000}';
BEGIN
  -- 要放行的：单独配了更长的总上限；没单独配、窗口低于全局上限；两个都没配
  FOREACH v_models IN ARRAY ARRAY[
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":13000}]'::jsonb,
    '[{"first_token_timeout_ms":6000}]',
    '[{}]'
  ] LOOP
    PERFORM admin.validate_model_catalog_first_token(
      v_base || jsonb_build_object('tiers', jsonb_build_array(jsonb_build_object('models', v_models)))
    );
  END LOOP;
  -- 仍要拒绝的；最后一条确认前一个模型的上限不会带到下一个模型
  FOREACH v_models IN ARRAY ARRAY[
    '[{"first_token_timeout_ms":6500}]'::jsonb,
    '[{"first_token_timeout_ms":0,"first_token_deadline_ms":13000}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":8000}]',
    '[{"first_token_timeout_ms":5500,"first_token_deadline_ms":5000}]',
    '[{"first_token_timeout_ms":2000,"first_token_deadline_ms":3000}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":110001}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":9000.5}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":"13000"}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":null}]',
    '[{"first_token_timeout_ms":8000,"first_token_deadline_ms":13000},{"first_token_timeout_ms":8000}]'
  ] LOOP
    BEGIN
      PERFORM admin.validate_model_catalog_first_token(
        v_base || jsonb_build_object('tiers', jsonb_build_array(jsonb_build_object('models', v_models)))
      );
    EXCEPTION WHEN sqlstate '22023' THEN
      CONTINUE;
    END;
    RAISE EXCEPTION 'first-token validator: invalid configuration accepted: %', v_models;
  END LOOP;
END
$verify$;

COMMIT;
