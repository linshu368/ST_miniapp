-- domain: app_core（小说实体：novels / novel_chapters / import_novel）+ features（喜欢、阅读进度）+ admin（novel_feed_config 托管 key）
-- 设计：.trellis/tasks/11-30-novel-reading/design.md §2。
--
-- 小说第一期：
--   - app_core.novels：一部上架小说的元数据（E）。第二期世界观 / 角色会引用，属跨功能根数据，故放 app_core。
--     只由 app_core.import_novel 写入；下架改 status='hidden'。
--   - app_core.novel_chapters：正文按章存（E 子表），每章 1–10000 字。
--   - features.novel_likes：喜欢 = 收藏（S，用户 × 小说关系）。
--   - features.novel_reading_progress：每人每书最新阅读位置（S，最后写入为准）。
--   - features 两表 FK → app_core.novels / app_core.users，与 character_favorites → characters 同一惯例（指向根实体）。
--   - novel_feed_config：推荐与热门榜参数（托管 key，迁移不写值；未配置时后端用默认值）。
-- 读写方：backend（Prisma，postgres 角色）。浏览器无直连：RLS 开启，收回 PUBLIC / anon / authenticated。
-- 容量：首批正文约 150MB，全库约 1 万部约 650MB（TOAST 压缩）。
--
-- 执行：本地 PG17（scripts/test-novels-migration.sh）→ TEST → 生产（另行授权）→ 导入 → 后端 → 前端。
--       只新建对象，不改已有表数据；validate_managed_config_value 原地加一个分支（锚点必须恰好一处，否则拒绝）。
-- 回滚：先回退前端 / 后端（数据保留）。确需删除数据时另行授权：
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'novel_feed_config';
--   DROP FUNCTION app_core.import_novel(text,text,text,text,text[],integer,text,text[]);
--   DROP TABLE features.novel_reading_progress, features.novel_likes, app_core.novel_chapters, app_core.novels;
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('app_core.users') IS NULL OR to_regnamespace('features') IS NULL
     OR to_regclass('admin.managed_config_keys') IS NULL THEN
    RAISE EXCEPTION 'novels: prerequisite app_core.users / features schema / admin.managed_config_keys missing';
  END IF;
END
$preflight$;

CREATE TABLE IF NOT EXISTS app_core.novels (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  source_key text NOT NULL,
  source_title text NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  tags text[] NOT NULL DEFAULT '{}',
  source_star_count integer NOT NULL,
  chapter_count integer NOT NULL,
  char_count integer NOT NULL,
  content_sha256 text NOT NULL,
  status text NOT NULL DEFAULT 'listed',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT novels_pkey PRIMARY KEY (id),
  CONSTRAINT novels_source_key_key UNIQUE (source_key),
  CONSTRAINT novels_source_key_check CHECK (char_length(source_key) BETWEEN 1 AND 128),
  CONSTRAINT novels_title_check CHECK (char_length(btrim(title)) BETWEEN 1 AND 60),
  CONSTRAINT novels_summary_check CHECK (char_length(summary) <= 200),
  CONSTRAINT novels_tags_check CHECK (cardinality(tags) <= 12),
  CONSTRAINT novels_source_star_count_check CHECK (source_star_count >= 0),
  CONSTRAINT novels_chapter_count_check CHECK (chapter_count >= 1),
  CONSTRAINT novels_char_count_check CHECK (char_count >= 1),
  CONSTRAINT novels_content_sha256_check CHECK (content_sha256 ~ '^[0-9a-f]{64}$'),
  CONSTRAINT novels_status_check CHECK (status IN ('listed', 'hidden'))
);
ALTER TABLE app_core.novels OWNER TO postgres;
COMMENT ON TABLE app_core.novels IS '上架小说元数据；只由 app_core.import_novel 写入，下架改 status=hidden';
COMMENT ON COLUMN app_core.novels.source_key IS '离线批次的稳定 ID（catalog job_id），导入幂等键';
COMMENT ON COLUMN app_core.novels.source_title IS '原始书名（常混标签 / 作者），只留档不展示';
COMMENT ON COLUMN app_core.novels.title IS '展示书名（离线模型清理后）';
COMMENT ON COLUMN app_core.novels.summary IS '展示简介：正文前 100 字';
COMMENT ON COLUMN app_core.novels.source_star_count IS '来源站星标数，喜欢数 = 它 + 本站喜欢；热门榜按它选池';
COMMENT ON COLUMN app_core.novels.content_sha256 IS '分章结果指纹（各章按 U+0000 连接后的 SHA-256）；变化才替换正文';

CREATE TABLE IF NOT EXISTS app_core.novel_chapters (
  novel_id uuid NOT NULL,
  chapter_no integer NOT NULL,
  body text NOT NULL,
  CONSTRAINT novel_chapters_pkey PRIMARY KEY (novel_id, chapter_no),
  CONSTRAINT novel_chapters_novel_fkey FOREIGN KEY (novel_id) REFERENCES app_core.novels(id) ON DELETE CASCADE,
  CONSTRAINT novel_chapters_chapter_no_check CHECK (chapter_no >= 1),
  CONSTRAINT novel_chapters_body_check CHECK (char_length(body) BETWEEN 1 AND 10000)
);
ALTER TABLE app_core.novel_chapters OWNER TO postgres;
COMMENT ON TABLE app_core.novel_chapters IS '小说正文，一章一行，每章 1–10000 字；chapter_no 从 1 连续编号';

CREATE TABLE IF NOT EXISTS features.novel_likes (
  novel_id uuid NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT novel_likes_pkey PRIMARY KEY (novel_id, user_id),
  CONSTRAINT novel_likes_novel_fkey FOREIGN KEY (novel_id) REFERENCES app_core.novels(id) ON DELETE CASCADE,
  CONSTRAINT novel_likes_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS novel_likes_user_idx ON features.novel_likes (user_id, created_at DESC);
ALTER TABLE features.novel_likes OWNER TO postgres;
COMMENT ON TABLE features.novel_likes IS '小说喜欢（= 收藏）；显式布尔写入，可重试';

CREATE TABLE IF NOT EXISTS features.novel_reading_progress (
  user_id uuid NOT NULL,
  novel_id uuid NOT NULL,
  chapter_no integer NOT NULL,
  position numeric(5,4) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT novel_reading_progress_pkey PRIMARY KEY (user_id, novel_id),
  CONSTRAINT novel_reading_progress_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT novel_reading_progress_novel_fkey FOREIGN KEY (novel_id) REFERENCES app_core.novels(id) ON DELETE CASCADE,
  CONSTRAINT novel_reading_progress_chapter_no_check CHECK (chapter_no >= 1),
  CONSTRAINT novel_reading_progress_position_check CHECK (position BETWEEN 0 AND 1)
);
CREATE INDEX IF NOT EXISTS novel_reading_progress_user_idx ON features.novel_reading_progress (user_id, updated_at DESC);
ALTER TABLE features.novel_reading_progress OWNER TO postgres;
COMMENT ON TABLE features.novel_reading_progress IS '每人每书最新阅读位置（章号 + 章内比例），最后写入为准';

ALTER TABLE app_core.novels ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.novel_chapters ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.novel_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.novel_reading_progress ENABLE ROW LEVEL SECURITY;
-- 清掉继承的默认授权；后端经 Prisma（postgres）读写，service_role 只留只读排障。
REVOKE ALL ON app_core.novels, app_core.novel_chapters, features.novel_likes, features.novel_reading_progress
  FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON app_core.novels, app_core.novel_chapters, features.novel_likes, features.novel_reading_progress
  TO service_role;

-- 单部小说一个事务：元数据 upsert；分章指纹变了才替换正文。重跑同一批无副作用；已下架的不会被重新上架。
CREATE OR REPLACE FUNCTION app_core.import_novel(
  p_source_key text,
  p_source_title text,
  p_title text,
  p_summary text,
  p_tags text[],
  p_source_star_count integer,
  p_content_sha256 text,
  p_chapters text[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $import$
DECLARE
  v_id uuid;
  v_sha text;
  v_chars integer;
BEGIN
  IF p_source_key IS NULL OR p_source_title IS NULL OR p_title IS NULL OR p_summary IS NULL
     OR p_tags IS NULL OR p_source_star_count IS NULL OR p_content_sha256 IS NULL
     OR p_chapters IS NULL OR cardinality(p_chapters) = 0
     OR array_position(p_tags, NULL) IS NOT NULL
     OR EXISTS (SELECT 1 FROM unnest(p_chapters) AS c(body) WHERE body IS NULL OR char_length(body) NOT BETWEEN 1 AND 10000) THEN
    RAISE EXCEPTION 'invalid novel import' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('novel-import:' || p_source_key, 0));
  SELECT sum(char_length(body))::integer INTO v_chars FROM unnest(p_chapters) AS c(body);
  SELECT id, content_sha256 INTO v_id, v_sha FROM app_core.novels WHERE source_key = p_source_key FOR UPDATE;
  IF v_id IS NULL THEN
    INSERT INTO app_core.novels (source_key, source_title, title, summary, tags, source_star_count,
                                 chapter_count, char_count, content_sha256)
    VALUES (p_source_key, p_source_title, btrim(p_title), p_summary, p_tags, p_source_star_count,
            cardinality(p_chapters), v_chars, p_content_sha256)
    RETURNING id INTO v_id;
  ELSE
    UPDATE app_core.novels
       SET source_title = p_source_title, title = btrim(p_title), summary = p_summary, tags = p_tags,
           source_star_count = p_source_star_count, chapter_count = cardinality(p_chapters),
           char_count = v_chars, content_sha256 = p_content_sha256, updated_at = now()
     WHERE id = v_id;
    IF v_sha = p_content_sha256 THEN
      RETURN v_id;
    END IF;
    DELETE FROM app_core.novel_chapters WHERE novel_id = v_id;
  END IF;
  INSERT INTO app_core.novel_chapters (novel_id, chapter_no, body)
  SELECT v_id, ord::integer, body FROM unnest(p_chapters) WITH ORDINALITY AS c(body, ord);
  RETURN v_id;
END
$import$;
ALTER FUNCTION app_core.import_novel(text,text,text,text,text[],integer,text,text[]) OWNER TO postgres;
REVOKE ALL ON FUNCTION app_core.import_novel(text,text,text,text,text[],integer,text,text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.import_novel(text,text,text,text,text[],integer,text,text[]) TO service_role;
COMMENT ON FUNCTION app_core.import_novel(text,text,text,text,text[],integer,text,text[]) IS
  '离线导入单部小说（幂等，按 source_key）；分章指纹不变只更新元数据，status 保持不变';

INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES ('novel_feed_config', 'operations_config', '小说推荐：质量加权指数、本站喜欢权重、读过降权；热门榜星标门槛、本数、轮换天数')
ON CONFLICT (config_key) DO NOTHING;

DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''status_memory_model_config'' THEN';
  v_error constant text :=
    E'\n        RAISE EXCEPTION ''novel_feed_config requires alpha, platform_like_weight, base_weight, seen_factor, hot_min_stars, hot_size, hot_rotation_days'''
    || E'\n          USING ERRCODE = ''22023'';';
  v_branch constant text := E'\n    WHEN ''novel_feed_config'' THEN'
    || E'\n      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> ''object'''
    || E'\n         OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 7'
    || E'\n         OR EXISTS (SELECT 1 FROM unnest(ARRAY[''alpha'',''platform_like_weight'',''base_weight'',''seen_factor'',''hot_min_stars'',''hot_size'',''hot_rotation_days'']) AS k(name)'
    || E'\n                    WHERE jsonb_typeof(p_value -> name) IS DISTINCT FROM ''number'') THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n      IF (p_value ->> ''alpha'')::numeric NOT BETWEEN 0 AND 10'
    || E'\n         OR (p_value ->> ''platform_like_weight'')::numeric NOT BETWEEN 0 AND 1000'
    || E'\n         OR (p_value ->> ''base_weight'')::numeric NOT BETWEEN 1 AND 100000'
    || E'\n         OR (p_value ->> ''seen_factor'')::numeric NOT BETWEEN 0 AND 1'
    || E'\n         OR (p_value ->> ''hot_min_stars'')::numeric NOT BETWEEN 0 AND 100000'
    || E'\n         OR (p_value ->> ''hot_size'')::numeric NOT BETWEEN 1 AND 100'
    || E'\n         OR (p_value ->> ''hot_rotation_days'')::numeric NOT BETWEEN 1 AND 30 THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''novel_feed_config''' IN v_def) > 0 THEN
    RETURN;  -- 已加过（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'novel_feed_config: expected exactly one status_memory_model_config branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || substr(v_anchor, 2));
END
$branch$;

-- 核对：合法值通过；文本、缺字段、多字段、类型不对、越界都拒绝（22023）
DO $verify$
DECLARE
  v_ok constant jsonb := '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}';
  v_bad jsonb[] := ARRAY[
    '{"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}',
    '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3,"extra":1}',
    '{"alpha":"3","platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}',
    '{"alpha":11,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}',
    '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":1.5,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}',
    '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":0,"hot_rotation_days":3}',
    '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":0}',
    '[]'
  ]::jsonb[];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value('novel_feed_config', v_ok, NULL);
  BEGIN
    PERFORM admin.validate_managed_config_value('novel_feed_config', NULL, 'text');
    RAISE EXCEPTION 'novel_feed_config: text value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('novel_feed_config', v_item, NULL);
      RAISE EXCEPTION 'novel_feed_config: invalid value accepted: %', v_item;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
END
$verify$;

COMMIT;
