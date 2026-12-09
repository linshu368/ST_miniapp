-- domain: billing
-- 2026-12-09 一次性清理：两笔 2026-12-02 的对话扣费卡在 pending，回复已正常送达（success / stop），
-- 但结算一直没落地，各占着用户 15 星尘的预留，一周来用户用不了这 30。用户决定清掉。
-- 处理：两行标为 waived 并写 settled_at（不扣费）；guard_chat_reservation 触发器随之把预留清零。
-- 只动下面两个 id，且只在仍是「pending、未结算、未扣费」时才动；TEST 上没有这两行，执行为空操作。
-- 生产只读核对（12-09）：全库只有这两行还占着预留；12-02 09:43 之后没有新的卡住预留。
-- 可重复执行：第二次没有可改的行。回滚：不需要（只是放开预留、不收这两笔）。
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $release$
DECLARE v_found int; v_updated int; v_left int;
BEGIN
  WITH locked AS (
    SELECT id FROM billing.usage_charges
    WHERE id IN ('a177f64d-5878-4c2a-aae2-1625d5e02eb7', 'b6eae36a-7eb4-40b9-bc9e-4fa59ca7280b')
      AND kind = 'chat_text' AND status = 'pending' AND settled_at IS NULL AND charged_credits = 0
    FOR UPDATE
  )
  SELECT count(*) INTO v_found FROM locked;

  UPDATE billing.usage_charges
  SET status = 'waived', settled_at = now(), updated_at = now()
  WHERE id IN ('a177f64d-5878-4c2a-aae2-1625d5e02eb7', 'b6eae36a-7eb4-40b9-bc9e-4fa59ca7280b')
    AND kind = 'chat_text' AND status = 'pending' AND settled_at IS NULL AND charged_credits = 0;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  SELECT count(*) INTO v_left FROM billing.usage_charges
    WHERE id IN ('a177f64d-5878-4c2a-aae2-1625d5e02eb7', 'b6eae36a-7eb4-40b9-bc9e-4fa59ca7280b')
      AND (reserved_main_credits > 0 OR reserved_bonus_credits > 0);
  IF v_updated <> v_found OR v_left > 0 THEN
    RAISE EXCEPTION 'release_stale_chat_holds: found %, updated %, still holding %', v_found, v_updated, v_left;
  END IF;
  RAISE NOTICE 'release_stale_chat_holds: released % stale holds', v_updated;
END;
$release$;

COMMIT;
