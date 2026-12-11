-- Domain: traffic（秘境启动归因）
--
-- 幕间站点已移出主项目（独立仓库 linshu368/mujian-drama-site），主后端已删 /api/growth/mujian-entry。
-- traffic.record_app_entry 只保留秘境通用归因：建用户、首次进入时间、首个有效来源、渠道点击 +1；
-- 去掉幕间资格快照与转化对账，删掉只有它读写的 traffic.app_entry_facts。
-- 2026-12-11 生产只读核对：该表 5875 行（幕间 3 行），没有其他函数、视图、定时任务、外键、触发器或 RLS 引用它。
-- 签名、返回里的 recorded / source_id、属主与执行权限不变（CREATE OR REPLACE 保留 ACL）；p_surface 只接受 'mijing'。
-- 并发：两处 UPDATE 都带 IS NULL 条件，并发启动在行锁上重判条件，来源与点击只记一次，不再需要咨询锁和 users 行锁。
-- 执行前核对现行函数原文 md5（表还在时必须是审核过的生产原文），对不上拒绝执行；表已删除视为已执行，重跑无变化。
--
-- 执行顺序：先发后端（新后端只用 'mijing'、不读 eligibility/converted），再 TEST → 生产。
-- 锁：DROP TABLE 要短暂锁 traffic.app_entry_facts 与外键所指的 app_core.users，lock_timeout 5s，等不到就整体回滚，可重试。
-- 回滚：表里只有幕间转化记录，删除后不恢复数据；需要恢复旧函数时，从 fixtures/strip_mujian_entry_baseline.sql
-- 取旧函数与建表语句另写迁移重建，不改本文件。
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE
  v_md5 text := md5(replace(pg_get_functiondef(
    'traffic.record_app_entry(text,text,text,timestamptz)'::regprocedure), chr(13), ''));
BEGIN
  IF to_regclass('traffic.app_entry_facts') IS NOT NULL AND v_md5 <> '48287c82c0807e050f51686042ef3d3c' THEN
    RAISE EXCEPTION 'traffic.record_app_entry differs from the reviewed production text (md5 %)', v_md5;
  END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION traffic.record_app_entry(p_tg_id text, p_surface text, p_source text, p_launch timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_user_id uuid;
  v_source text := COALESCE(p_source, '');
  v_changed integer;
BEGIN
  -- p_surface 留在签名里以免改调用方与权限；幕间已移出，只认秘境。
  IF p_tg_id !~ '^[1-9][0-9]*$' OR p_surface IS DISTINCT FROM 'mijing' OR p_launch IS NULL
    OR p_launch > clock_timestamp() + interval '30 seconds'
    OR p_launch < clock_timestamp() - interval '24 hours'
    OR (v_source <> '' AND v_source !~ '^[A-Za-z0-9_-]{3,64}$') THEN
    RAISE EXCEPTION 'invalid verified entry';
  END IF;
  SELECT e.user_id INTO v_user_id FROM app_core.ensure_user(p_tg_id) e;
  INSERT INTO traffic.user_attributions (user_id) VALUES (v_user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE traffic.user_attributions SET miniapp_entered_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE user_id = v_user_id AND miniapp_entered_at IS NULL;
  IF v_source <> '' AND EXISTS(SELECT 1 FROM traffic.botlinks WHERE source_id = v_source) THEN
    UPDATE traffic.user_attributions SET source_id = v_source, updated_at = clock_timestamp()
      WHERE user_id = v_user_id AND source_id IS NULL;
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    IF v_changed > 0 THEN PERFORM traffic.increment_click(v_source); END IF;
  END IF;
  RETURN jsonb_build_object('recorded', true, 'source_id', NULLIF(v_source, ''));
END;
$function$;

DROP TABLE IF EXISTS traffic.app_entry_facts;

COMMIT;
