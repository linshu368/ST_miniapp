-- Domain: features（大厅日榜 / 周榜 / 月榜的排序分）
--
-- 做什么：新建 features.lobby_board_scores，每张上榜的卡在每个榜一行，由大厅排序刷新任务每小时整份重算。
--   榜单只决定大厅列表的先后顺序；没进这张表的卡排在后面，沿用推荐顺序，所以表为空时列表也不会空。
-- 前置：app_core.characters。
-- 执行：TEST → 生产；先库后码。表不存在时后端按「没有人上榜」处理，先后颠倒也不会让大厅报错。
-- 回滚：DROP TABLE features.lobby_board_scores;（派生数据，随时可以重算）
-- 验证：pnpm test:lobby-ranking
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE IF NOT EXISTS features.lobby_board_scores (
  board text NOT NULL,
  character_id uuid NOT NULL,
  score numeric NOT NULL,
  people integer NOT NULL,
  computed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lobby_board_scores_pkey PRIMARY KEY (board, character_id),
  CONSTRAINT lobby_board_scores_character_fkey FOREIGN KEY (character_id)
    REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT lobby_board_scores_board_check CHECK (board IN ('daily', 'weekly', 'monthly')),
  CONSTRAINT lobby_board_scores_bounds_check CHECK (score >= 0 AND people >= 0)
);

CREATE INDEX IF NOT EXISTS lobby_board_scores_character_idx
  ON features.lobby_board_scores (character_id);

COMMENT ON TABLE features.lobby_board_scores IS
  'Derived ordering scores for the lobby daily/weekly/monthly boards; one row per qualified card per board, rebuilt hourly';
COMMENT ON COLUMN features.lobby_board_scores.people IS
  'Distinct people who chatted with the card inside the board window; for operators, never shown to players';

ALTER TABLE features.lobby_board_scores ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.lobby_board_scores FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON features.lobby_board_scores TO service_role;

COMMIT;
