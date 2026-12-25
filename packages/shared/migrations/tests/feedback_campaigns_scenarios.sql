-- 隔离功能与边界场景：名单解析、fingerprint 校验、冻结触发器、并发认领、幂等发奖、奖励 0、结束后提交、权限、对账
DO $$
DECLARE
  v_admin uuid := '00000000-0000-4000-8000-000000000001';
  v_user_tg uuid := '00000000-0000-4000-8000-000000000011';
  v_user_email uuid := '00000000-0000-4000-8000-000000000012';
  v_auth_sub uuid := '00000000-0000-4000-8000-000000000022';
  v_camp1 uuid;
  v_camp2 uuid;
  v_camp_zero uuid;
  v_res record;
  v_pub record;
  v_resp record;
  v_claimed integer;
  v_ledger_sum numeric;
  v_resp_sum numeric;
  v_caught boolean;
BEGIN
  INSERT INTO admin.admin_users (user_id, email, role) VALUES (v_admin, 'ops@example.com', 'owner');
  INSERT INTO app_core.users (id, tg_id) VALUES (v_user_tg, '10001'), (v_user_email, NULL);
  INSERT INTO auth.users (id, email) VALUES (v_auth_sub, 'UserB@Example.com');
  INSERT INTO app_core.email_identities (subject, user_id) VALUES (v_auth_sub, v_user_email);

  -- 1. 名单解析：tg_id + 邮箱大小写 + 重复去重 + 未匹配列出
  SELECT * INTO v_res FROM features.resolve_feedback_campaign_targets(
    ARRAY['10001', '99999', ' 10001 '],
    ARRAY['USERB@example.com', 'missing@example.com']
  );
  IF v_res.matched_count <> 2
     OR v_res.unmatched_tg_ids <> ARRAY['99999']
     OR v_res.unmatched_emails <> ARRAY['missing@example.com'] THEN
    RAISE EXCEPTION 'resolve_feedback_campaign_targets failed: %', v_res;
  END IF;

  -- 2. 创建草稿与 fingerprint 不符拒绝
  INSERT INTO features.feedback_campaigns (
    name, title, body, placeholder, min_chars, max_chars, reward_credits, surfaces, target_tg_ids, target_emails, created_by
  ) VALUES (
    '问卷1', '请反馈体验', '请告诉我们你的建议', '输入建议', 2, 200, 30,
    ARRAY['telegram','web','android'], ARRAY['10001'], ARRAY['userb@example.com'], v_admin
  ) RETURNING id INTO v_camp1;

  v_caught := false;
  BEGIN
    PERFORM * FROM features.publish_feedback_campaign(v_camp1, v_admin, 'wrong-fp');
  EXCEPTION WHEN OTHERS THEN
    IF position('target_changed' IN SQLERRM) > 0 THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'expected target_changed'; END IF;

  -- 3. 正确 fingerprint 发布成功并写审计
  SELECT * INTO v_pub FROM features.publish_feedback_campaign(v_camp1, v_admin, v_res.fingerprint);
  IF v_pub.matched_count <> 2 THEN RAISE EXCEPTION 'unexpected publish count: %', v_pub.matched_count; END IF;
  IF NOT EXISTS (SELECT 1 FROM admin.audit_logs WHERE action = 'feedback_campaign.publish' AND record_id = v_camp1::text) THEN
    RAISE EXCEPTION 'missing publish audit log';
  END IF;

  -- 4. 冻结触发器：发布后不可改内容/奖励/端/名单，只允许改 name / ends_at
  UPDATE features.feedback_campaigns SET name = '问卷1-改名', ends_at = now() + interval '7 days' WHERE id = v_camp1;
  v_caught := false;
  BEGIN
    UPDATE features.feedback_campaigns SET reward_credits = 50 WHERE id = v_camp1;
  EXCEPTION WHEN OTHERS THEN
    IF position('feedback_campaign_frozen' IN SQLERRM) > 0 THEN v_caught := true; END IF;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'expected freeze trigger to reject reward update'; END IF;

  -- 5. shown 认领并发幂等：第二次认领返回 0 行
  UPDATE features.feedback_campaign_deliveries
  SET status = 'shown', shown_at = now(), shown_surface = 'web'
  WHERE user_id = v_user_tg AND campaign_id = v_camp1 AND status = 'pending';
  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  IF v_claimed <> 1 THEN RAISE EXCEPTION 'first claim failed'; END IF;

  UPDATE features.feedback_campaign_deliveries
  SET status = 'shown', shown_at = now(), shown_surface = 'telegram'
  WHERE user_id = v_user_tg AND campaign_id = v_camp1 AND status = 'pending';
  GET DIAGNOSTICS v_claimed = ROW_COUNT;
  IF v_claimed <> 0 THEN RAISE EXCEPTION 'second claim should return 0'; END IF;

  -- 6. 字数不合规拒绝（整个事务不落库）
  v_caught := false;
  BEGIN
    PERFORM * FROM features.respond_feedback_campaigns(
      v_user_tg, 'web',
      jsonb_build_array(jsonb_build_object('campaign_id', v_camp1, 'answer', 'a')),
      ARRAY[]::uuid[]
    );
  EXCEPTION WHEN SQLSTATE '22023' THEN
    v_caught := true;
  END;
  IF NOT v_caught THEN RAISE EXCEPTION 'expected 22023 for too short answer'; END IF;

  -- 7. 正常提交发奖 +30；重复提交返回 already_submitted 且不再发奖
  SELECT * INTO v_resp FROM features.respond_feedback_campaigns(
    v_user_tg, 'web',
    jsonb_build_array(jsonb_build_object('campaign_id', v_camp1, 'answer', '很好用，希望加更多角色')),
    ARRAY[]::uuid[]
  );
  IF v_resp.total_credits <> 30 THEN RAISE EXCEPTION 'expected 30 credits, got %', v_resp.total_credits; END IF;

  SELECT * INTO v_resp FROM features.respond_feedback_campaigns(
    v_user_tg, 'web',
    jsonb_build_array(jsonb_build_object('campaign_id', v_camp1, 'answer', '重复提交')),
    ARRAY[]::uuid[]
  );
  IF v_resp.total_credits <> 0 OR (v_resp.results->0->>'status') <> 'already_submitted' THEN
    RAISE EXCEPTION 'expected already_submitted on duplicate submit: %', v_resp;
  END IF;

  -- 8. 奖励 0 不产生流水
  INSERT INTO features.feedback_campaigns (
    name, title, body, min_chars, max_chars, reward_credits, surfaces, target_tg_ids, created_by
  ) VALUES (
    '无奖问卷', '顺手反馈', '无奖励测试', 2, 100, 0, ARRAY['telegram'], ARRAY['10001'], v_admin
  ) RETURNING id INTO v_camp_zero;
  SELECT fingerprint INTO v_res FROM features.resolve_feedback_campaign_targets(ARRAY['10001'], ARRAY[]::text[]);
  PERFORM * FROM features.publish_feedback_campaign(v_camp_zero, v_admin, v_res.fingerprint);
  UPDATE features.feedback_campaign_deliveries
  SET status = 'shown', shown_at = now(), shown_surface = 'telegram'
  WHERE user_id = v_user_tg AND campaign_id = v_camp_zero AND status = 'pending';
  SELECT * INTO v_resp FROM features.respond_feedback_campaigns(
    v_user_tg, 'telegram',
    jsonb_build_array(jsonb_build_object('campaign_id', v_camp_zero, 'answer', '感谢')),
    ARRAY[]::uuid[]
  );
  IF v_resp.total_credits <> 0 THEN RAISE EXCEPTION 'zero-reward should grant 0'; END IF;
  IF EXISTS (SELECT 1 FROM features.feedback_campaign_responses WHERE campaign_id = v_camp_zero AND wallet_ledger_id IS NOT NULL) THEN
    RAISE EXCEPTION 'zero-reward should not create ledger_id';
  END IF;

  -- 9. 结束后再提交返回 closed 且不发奖
  INSERT INTO features.feedback_campaigns (
    name, title, body, min_chars, max_chars, reward_credits, surfaces, target_emails, created_by
  ) VALUES (
    '结束测试', '即将结束', '测试结束后提交', 2, 100, 20, ARRAY['web'], ARRAY['userb@example.com'], v_admin
  ) RETURNING id INTO v_camp2;
  SELECT fingerprint INTO v_res FROM features.resolve_feedback_campaign_targets(ARRAY[]::text[], ARRAY['userb@example.com']);
  PERFORM * FROM features.publish_feedback_campaign(v_camp2, v_admin, v_res.fingerprint);
  UPDATE features.feedback_campaign_deliveries
  SET status = 'shown', shown_at = now(), shown_surface = 'web'
  WHERE user_id = v_user_email AND campaign_id = v_camp2 AND status = 'pending';
  PERFORM * FROM features.end_feedback_campaign(v_camp2, v_admin);
  SELECT * INTO v_resp FROM features.respond_feedback_campaigns(
    v_user_email, 'web',
    jsonb_build_array(jsonb_build_object('campaign_id', v_camp2, 'answer', '来晚了')),
    ARRAY[]::uuid[]
  );
  IF v_resp.total_credits <> 0 OR (v_resp.results->0->>'status') <> 'closed' THEN
    RAISE EXCEPTION 'expected closed after end: %', v_resp;
  END IF;

  -- 10. 权限检查：anon/authenticated 无表权限与函数执行权
  IF has_table_privilege('anon', 'features.feedback_campaigns', 'SELECT')
     OR has_table_privilege('authenticated', 'features.feedback_campaign_responses', 'SELECT')
     OR has_function_privilege('anon', 'features.respond_feedback_campaigns(uuid,text,jsonb,uuid[])', 'EXECUTE')
     OR has_function_privilege('authenticated', 'features.publish_feedback_campaign(uuid,uuid,text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'privilege leak detected';
  END IF;

  -- 11. 对账：流水合计 = 回答表关联问卷奖励合计
  SELECT coalesce(sum(amount), 0) INTO v_ledger_sum
  FROM billing.wallet_ledger
  WHERE reference_type = 'feedback_campaign';

  SELECT coalesce(sum(c.reward_credits), 0) INTO v_resp_sum
  FROM features.feedback_campaign_responses r
  JOIN features.feedback_campaigns c ON c.id = r.campaign_id;

  IF v_ledger_sum <> v_resp_sum OR v_ledger_sum <> 30 THEN
    RAISE EXCEPTION 'reconciliation mismatch: ledger=% resp=%', v_ledger_sum, v_resp_sum;
  END IF;
END $$;
