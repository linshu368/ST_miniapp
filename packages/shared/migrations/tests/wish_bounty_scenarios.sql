-- 20261219_wish_bounty.sql 迁移后的端到端场景（虚构数据；以 service_role 走后端同一入口）。
-- 心愿：W2 撤回退款 / W1 三张回应手动分配 / W3 无回应到期退款 / W4 单张回应全给 / W5 按轮数自动分 / W6 全 0 平分 / WF 免费署名
\set ON_ERROR_STOP 1
\set owner '''00000000-0000-4000-8000-000000000001'''
\set poor '''00000000-0000-4000-8000-000000000002'''
\set c1 '''00000000-0000-4000-8000-000000000011'''
\set c2 '''00000000-0000-4000-8000-000000000012'''
\set c3 '''00000000-0000-4000-8000-000000000013'''
\set sup '''00000000-0000-4000-8000-000000000021'''

-- ── 卡：心愿前发布的旧卡、心愿后的新卡（每位作者若干张）、许愿人自己的卡 ──
SELECT wbt.card('ca000000-0000-4000-8000-000000000001', :c1, '旧卡', now() - interval '2 days');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000a1', :c1, '剑客A', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000b1', :c1, '剑客B', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000a2', :c2, '琴师', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000a3', :c3, '刺客', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000c1', :c1, '平分一', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000c2', :c2, '平分二', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-0000000000c3', :c3, '平分三', now() - interval '1 hour');
SELECT wbt.card('ca000000-0000-4000-8000-000000000000', :owner, '许愿人自己的卡', now() - interval '1 hour');

-- ── 发布 ──
SET ROLE service_role;
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-00000000000f', 'create',
  '{"body":"想要一个会做饭的管家","visibility":"public","anonymous":false}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000002', 'create',
  '{"body":"W2 想要一只猫","visibility":"public","bounty_credits":300}');
RESET ROLE;
SELECT wbt.assert(wbt.wallet(:owner) = '4900.0/0.0', 'W2 托管先吃分成池 200: ' || wbt.wallet(:owner));
SELECT wbt.assert((SELECT creator_reward_delta FROM billing.wallet_ledger WHERE debit_key = 'wish_bounty_hold:e1000000-0000-4000-8000-000000000002') = -200, 'hold 记分成池份额');

SET ROLE service_role;
-- 同一请求重试不重复扣；内容不同算冲突。
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000002', 'create',
  '{"body":"W2 想要一只猫","visibility":"public","bounty_credits":300}');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000002','create','{"body":"W2 想要一只猫","visibility":"public","bounty_credits":1000}')$$,
  'P0409', 'wish already exists');
-- 非法档位、类型。
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-0000000000ff','create','{"body":"x","visibility":"public","bounty_credits":500}')$$, '22023');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-0000000000ff','create','{"body":"x","visibility":"public","anonymous":"no"}')$$, '22023');
-- 余额不足整条不落。
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000002',
  'e1000000-0000-4000-8000-0000000000ee','create','{"body":"穷","visibility":"public","bounty_credits":3000}')$$,
  'P0001', 'MAIN_CREDITS_INSUFFICIENT');
RESET ROLE;
SELECT wbt.assert(wbt.wallet(:owner) = '4900.0/0.0', '重试不重扣');
SELECT wbt.assert(NOT EXISTS (SELECT 1 FROM features.character_wishes WHERE id = 'e1000000-0000-4000-8000-0000000000ee'), '余额不足不留心愿');
SELECT wbt.assert(wbt.wallet(:poor) = '100.0/0.0', '余额不足不扣');

-- ── W2 无回应撤回：全额退款并恢复分成池 ──
SET ROLE service_role;
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000002', 'withdraw', '{}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000002', 'withdraw', '{}');
RESET ROLE;
SELECT wbt.assert(wbt.wallet(:owner) = '5200.0/200.0', '撤回退款并恢复分成池: ' || wbt.wallet(:owner));
SELECT wbt.assert((SELECT status FROM billing.wish_bounties WHERE wish_id = 'e1000000-0000-4000-8000-000000000002') = 'refunded', 'W2 refunded');
SELECT wbt.assert((SELECT count(*) FROM billing.wallet_ledger WHERE entry_type = 'refund'
  AND metadata->>'reason' = 'wish_bounty') = 1, '只退一次');

-- ── W1/W3/W4/W5/W6 发布 ──
SET ROLE service_role;
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000001', 'create', '{"body":"W1 冷面剑客","visibility":"public","bounty_credits":1000}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000003', 'create', '{"body":"W3 没人理","visibility":"public","bounty_credits":300}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000004', 'create', '{"body":"W4 一张","visibility":"public","bounty_credits":1000}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000005', 'create', '{"body":"W5 按轮数","visibility":"public","bounty_credits":1000}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000006', 'create', '{"body":"W6 平分","visibility":"public","bounty_credits":1000}');
RESET ROLE;
SELECT wbt.assert(wbt.wallet(:owner) = '900.0/0.0', '五条悬赏共托管 4300: ' || wbt.wallet(:owner));
-- 心愿时间拨到一天前：一小时前发布的卡算"心愿之后的新卡"，两天前的旧卡不算。
UPDATE features.character_wishes SET created_at = now() - interval '1 day' WHERE id::text LIKE 'e1000000-%';

-- ── 回应规则 ──
SET ROLE service_role;
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000011',
  'e1000000-0000-4000-8000-000000000001','respond','{"character_id":"ca000000-0000-4000-8000-000000000001"}')$$, 'P0409', 'wish_card_not_new');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000001','respond','{"character_id":"ca000000-0000-4000-8000-000000000000"}')$$, 'P0409', 'wish_own');
SELECT features.mutate_character_wish(:c1, 'e1000000-0000-4000-8000-000000000001', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a1"}');
SELECT features.mutate_character_wish(:c1, 'e1000000-0000-4000-8000-000000000001', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a1"}');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000011',
  'e1000000-0000-4000-8000-000000000001','respond','{"character_id":"ca000000-0000-4000-8000-0000000000b1"}')$$, 'P0409', 'wish_creator_already_responded');
SELECT features.mutate_character_wish(:c2, 'e1000000-0000-4000-8000-000000000001', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a2"}');
SELECT features.mutate_character_wish(:c3, 'e1000000-0000-4000-8000-000000000001', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a3"}');
SELECT features.mutate_character_wish(:c2, 'e1000000-0000-4000-8000-000000000004', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a2"}');
SELECT features.mutate_character_wish(:c1, 'e1000000-0000-4000-8000-000000000005', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a1"}');
SELECT features.mutate_character_wish(:c2, 'e1000000-0000-4000-8000-000000000005', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a2"}');
SELECT features.mutate_character_wish(:c3, 'e1000000-0000-4000-8000-000000000005', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000a3"}');
SELECT features.mutate_character_wish(:c1, 'e1000000-0000-4000-8000-000000000006', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000c1"}');
SELECT features.mutate_character_wish(:c2, 'e1000000-0000-4000-8000-000000000006', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000c2"}');
SELECT features.mutate_character_wish(:c3, 'e1000000-0000-4000-8000-000000000006', 'respond', '{"character_id":"ca000000-0000-4000-8000-0000000000c3"}');
-- 免费心愿照旧：旧卡、自己的卡都能回应。
SELECT features.mutate_character_wish(:c1, 'e1000000-0000-4000-8000-00000000000f', 'respond', '{"character_id":"ca000000-0000-4000-8000-000000000001"}');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-00000000000f', 'respond', '{"character_id":"ca000000-0000-4000-8000-000000000000"}');
-- 有回应后不能撤回；征集中不能分配。
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000001','withdraw','{}')$$, 'P0409', 'wish_bounty_locked');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001',
  'e1000000-0000-4000-8000-000000000001','allocate','{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[]}')$$,
  'P0409', 'wish_bounty_not_allocating');
RESET ROLE;
-- W6 回应时间固定：c1 最早，平分余数给它。
UPDATE features.character_wish_responses SET created_at = now() - interval '3 hours' WHERE character_id = 'ca000000-0000-4000-8000-0000000000c1';
UPDATE features.character_wish_responses SET created_at = now() - interval '2 hours' WHERE character_id = 'ca000000-0000-4000-8000-0000000000c2';

-- ── 轮数：A 3 轮（重生成去重、失败不算）；琴师 1 轮（分支继承的 2 轮不算）；刺客 0 轮（心愿前的不算） ──
SELECT wbt.turn('5e000000-0000-4000-8000-000000000001', :owner, 'ca000000-0000-4000-8000-0000000000a1', 1, 1);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000001', :owner, 'ca000000-0000-4000-8000-0000000000a1', 2, 1);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000001', :owner, 'ca000000-0000-4000-8000-0000000000a1', 2, 2);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000001', :owner, 'ca000000-0000-4000-8000-0000000000a1', 3, 1);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000001', :owner, 'ca000000-0000-4000-8000-0000000000a1', 4, 1, 'failed');
SELECT wbt.turn('5e000000-0000-4000-8000-000000000002', :owner, 'ca000000-0000-4000-8000-0000000000a2', 1, 1, 'success', 2);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000002', :owner, 'ca000000-0000-4000-8000-0000000000a2', 2, 1, 'success', 2);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000002', :owner, 'ca000000-0000-4000-8000-0000000000a2', 3, 1, 'success', 2);
SELECT wbt.turn('5e000000-0000-4000-8000-000000000003', :owner, 'ca000000-0000-4000-8000-0000000000a3', 1, 1);
UPDATE experience.chat_history SET created_at = now() - interval '2 days' WHERE session_id = '5e000000-0000-4000-8000-000000000003';

-- ── 列表与详情 ──
SET ROLE service_role;
DO $$
DECLARE v jsonb; d jsonb;
BEGIN
  v := features.list_character_wishes('00000000-0000-4000-8000-000000000021', 'public', 'bounty', 1, 20, 'bounty');
  PERFORM wbt.assert((v->>'open_bounty_count')::int = 5 AND (v->>'total')::int = 5, '悬赏中 5 条: ' || v::text);
  PERFORM wbt.assert((v->'items'->0->'bounty'->>'credits')::numeric = 1000, '悬赏最高排前');
  v := features.list_character_wishes('00000000-0000-4000-8000-000000000021', 'public', 'newest', 1, 20, 'all');
  PERFORM wbt.assert((v->>'total')::int = 6, '全部 6 条（W2 已撤回）');
  PERFORM wbt.assert((SELECT x->'author'->>'name' FROM jsonb_array_elements(v->'items') x
                       WHERE x->>'id' = 'e1000000-0000-4000-8000-00000000000f') = '小林', '署名显示名字');
  PERFORM wbt.assert((SELECT x->'author' FROM jsonb_array_elements(v->'items') x
                       WHERE x->>'id' = 'e1000000-0000-4000-8000-000000000001') = 'null'::jsonb, '匿名不带名字');
  -- 旧后端（5 个具名参数）照常可用。
  v := features.list_character_wishes(p_user_id => '00000000-0000-4000-8000-000000000021', p_scope => 'public',
    p_sort => 'newest', p_page => 1, p_page_size => 12);
  PERFORM wbt.assert((v->>'total')::int = 6, '旧签名兼容');
  d := features.read_character_wish('00000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001');
  PERFORM wbt.assert(jsonb_array_length(d->'cards') = 3, 'W1 三张回应');
  PERFORM wbt.assert((SELECT string_agg(c->>'name' || ':' || (c->>'chat_turns'), ',' ORDER BY c->>'name') FROM jsonb_array_elements(d->'cards') c)
    = '刺客:0,剑客A:3,琴师:1', '许愿人看到轮数: ' || (d->'cards')::text);
  d := features.read_character_wish('00000000-0000-4000-8000-000000000011', 'e1000000-0000-4000-8000-000000000001');
  PERFORM wbt.assert((SELECT bool_and(c->'chat_turns' = 'null'::jsonb) FROM jsonb_array_elements(d->'cards') c), '别人看不到轮数');
  PERFORM wbt.assert((SELECT count(*) FROM jsonb_array_elements(d->'cards') c WHERE (c->>'is_mine')::boolean) = 1, '作者认出自己的卡');
END $$;
RESET ROLE;

-- ── 征集到期：W3 退款、W4 全给、W1/W5/W6 转待分配 ──
SELECT wbt.expire_collect(w) FROM unnest(ARRAY['e1000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000003',
  'e1000000-0000-4000-8000-000000000004','e1000000-0000-4000-8000-000000000005','e1000000-0000-4000-8000-000000000006']::uuid[]) w;
-- 征集到期后（任务还没跑）不再收回应。
SET ROLE service_role;
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000011',
  'e1000000-0000-4000-8000-000000000004','respond','{"character_id":"ca000000-0000-4000-8000-0000000000a1"}')$$, 'P0409', 'wish_bounty_closed');
RESET ROLE;
SELECT wbt.assert(features.close_due_character_wish_bounties() = 5, '处理 5 条到期');
SELECT wbt.assert(features.close_due_character_wish_bounties() = 0, '再跑不重复处理');
SELECT wbt.assert((SELECT string_agg(right(wish_id::text, 1) || status, ',' ORDER BY wish_id) FROM billing.wish_bounties)
  = '1allocating,2refunded,3refunded,4settled,5allocating,6allocating', '状态推进');
SELECT wbt.assert(wbt.wallet(:owner) = '1200.0/0.0', 'W3 退回: ' || wbt.wallet(:owner));
SELECT wbt.assert(wbt.wallet(:c2) = '1000.0/1000.0', 'W4 单张全给且计入分成池: ' || coalesce(wbt.wallet(:c2), 'null'));
SELECT wbt.assert((SELECT action_path FROM features.notifications WHERE business_key =
  'wish_bounty:allocate_due:e1000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000001')
  = '/wishes/e1000000-0000-4000-8000-000000000001/allocate', '待分配通知带分配页');
SELECT wbt.assert(EXISTS (SELECT 1 FROM features.notifications WHERE business_key =
  'wish_bounty:refunded:e1000000-0000-4000-8000-000000000003:00000000-0000-4000-8000-000000000001'), '退款通知');
SELECT wbt.assert(EXISTS (SELECT 1 FROM features.notifications WHERE business_key =
  'wish_bounty:awarded:e1000000-0000-4000-8000-000000000004:00000000-0000-4000-8000-000000000012'), '单张作者到账通知');

-- ── W1 手动分配 ──
SET ROLE service_role;
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":600},{"character_id":"ca000000-0000-4000-8000-0000000000a2","credits":300}]}')$$,
  '22023', 'wish bounty allocation must use the whole bounty');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":699.5},{"character_id":"ca000000-0000-4000-8000-0000000000a2","credits":300.5}]}')$$,
  '22023', 'wish bounty allocation must use the whole bounty');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000b1","credits":1000}]}')$$,
  '22023', 'invalid wish allocation');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":1000}],
    "reviews":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","text":"一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一"}]}')$$,
  '22023', 'invalid wish allocation');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000011','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":1000}]}')$$,
  'P0404', 'wish unavailable');
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000001', 'allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":700},{"character_id":"ca000000-0000-4000-8000-0000000000a2","credits":300}],
    "reviews":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","text":"  就是我想要的  "},{"character_id":"ca000000-0000-4000-8000-0000000000a3","text":"凑数的"}]}');
-- 同一请求重复提交：成功且不重复发；换请求 id：冲突。
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000001', 'allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000001","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":700},{"character_id":"ca000000-0000-4000-8000-0000000000a2","credits":300}]}');
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000001','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000002","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":1000}]}')$$,
  'P0409', 'wish_bounty_not_allocating');
DO $$
DECLARE d jsonb;
BEGIN
  d := features.read_character_wish('00000000-0000-4000-8000-000000000021', 'e1000000-0000-4000-8000-000000000001');
  PERFORM wbt.assert((SELECT string_agg(c->>'name' || ':' || coalesce(c->>'award_credits', '-') || ':' || coalesce(c->>'review', '-'), ',' ORDER BY c->>'name')
    FROM jsonb_array_elements(d->'cards') c) = '刺客:-:凑数的,剑客A:700.0:就是我想要的,琴师:300.0:-', '发放后公开金额与评价: ' || (d->'cards')::text);
  PERFORM wbt.assert(d->'wish'->'bounty'->>'settle_source' = 'manual', 'manual');
END $$;
RESET ROLE;
SELECT wbt.assert((SELECT count(*) FROM features.character_comments c JOIN features.character_wish_responses r ON r.review_comment_id = c.id
  WHERE r.wish_id = 'e1000000-0000-4000-8000-000000000001' AND c.user_id = '00000000-0000-4000-8000-000000000001') = 2, '评价进评论区并关联');
SELECT wbt.assert((SELECT count(*) FROM features.notifications WHERE kind = 'character_wish_bounty'
  AND metadata->>'wish_id' = 'e1000000-0000-4000-8000-000000000001' AND metadata->>'event' IN ('awarded', 'not_awarded')) = 3, '三位作者各一条');

-- ── 分配到期：W5 按轮数 750/250/0；W6 全 0 平分 334/333/333 ──
SELECT wbt.expire_allocate(w) FROM unnest(ARRAY['e1000000-0000-4000-8000-000000000005','e1000000-0000-4000-8000-000000000006']::uuid[]) w;
SELECT wbt.assert(features.close_due_character_wish_bounties() = 2, '处理 2 条分配到期');
SELECT wbt.assert((SELECT string_agg(right(character_id::text, 2) || '=' || award_credits::int || '@' || chat_turns, ',' ORDER BY character_id)
  FROM billing.wish_bounty_awards WHERE wish_id = 'e1000000-0000-4000-8000-000000000005') = 'a1=750@3,a2=250@1', 'W5 按轮数');
SELECT wbt.assert((SELECT string_agg(right(character_id::text, 2) || '=' || award_credits::int, ',' ORDER BY character_id)
  FROM billing.wish_bounty_awards WHERE wish_id = 'e1000000-0000-4000-8000-000000000006') = 'c1=334,c2=333,c3=333', 'W6 平分余数给最早回应');
SET ROLE service_role;
SELECT wbt.expect_error($$SELECT features.mutate_character_wish('00000000-0000-4000-8000-000000000001','e1000000-0000-4000-8000-000000000005','allocate',
  '{"request_id":"aa000000-0000-4000-8000-000000000005","awards":[{"character_id":"ca000000-0000-4000-8000-0000000000a1","credits":1000}]}')$$,
  'P0409', 'wish_bounty_not_allocating');
-- 已结清的心愿可以撤回（只是隐藏），不动钱。
SELECT features.mutate_character_wish(:owner, 'e1000000-0000-4000-8000-000000000004', 'withdraw', '{}');
DO $$ BEGIN
  PERFORM wbt.assert((features.list_character_wishes('00000000-0000-4000-8000-000000000001', 'mine', 'newest', 1, 20)->>'pending_allocation_count')::int = 0, '没有待分配');
END $$;
RESET ROLE;

-- ── 总账 ──
SELECT wbt.assert(wbt.wallet(:owner) = '1200.0/0.0', '许愿人终值: ' || wbt.wallet(:owner));
SELECT wbt.assert(wbt.wallet(:c1) = '1784.0/1784.0', 'c1 = 700+750+334: ' || wbt.wallet(:c1));
SELECT wbt.assert(wbt.wallet(:c2) = '1883.0/1883.0', 'c2 = 300+1000+250+333: ' || wbt.wallet(:c2));
SELECT wbt.assert(wbt.wallet(:c3) = '333.0/333.0', 'c3 = 333: ' || wbt.wallet(:c3));
DO $$
DECLARE held numeric; awarded numeric; refunded numeric; escrow numeric;
BEGIN
  SELECT sum(-amount) INTO held FROM billing.wallet_ledger WHERE entry_type = 'wish_bounty_hold';
  SELECT sum(amount) INTO awarded FROM billing.wallet_ledger WHERE entry_type = 'wish_bounty_award';
  SELECT sum(amount) INTO refunded FROM billing.wallet_ledger WHERE entry_type = 'refund' AND metadata->>'reason' = 'wish_bounty';
  SELECT coalesce(sum(bounty_credits), 0) INTO escrow FROM billing.wish_bounties WHERE status IN ('collecting', 'allocating');
  PERFORM wbt.assert(held = 4600 AND awarded = 4000 AND refunded = 600 AND escrow = 0 AND held = awarded + refunded + escrow,
    format('总账 held=%s awarded=%s refunded=%s escrow=%s', held, awarded, refunded, escrow));
  PERFORM wbt.assert((SELECT sum(award_credits) FROM billing.wish_bounty_awards) = awarded, '发放表与流水一致');
  PERFORM wbt.assert(NOT EXISTS (SELECT 1 FROM billing.wish_bounty_awards a JOIN billing.wallet_ledger l ON l.id = a.ledger_id
    WHERE l.amount <> a.award_credits OR l.user_id <> a.creator_user_id OR l.reference_id <> a.wish_id::text), '每条发放对上一条流水');
  PERFORM wbt.assert(NOT EXISTS (SELECT 1 FROM billing.wish_bounties b JOIN billing.wallet_ledger l ON l.id = b.hold_ledger_id
    WHERE -l.amount <> b.bounty_credits OR l.user_id <> b.owner_user_id), '每条托管对上一条流水');
  PERFORM wbt.assert((SELECT bool_and(refund_ledger_id IS NOT NULL) FROM billing.wish_bounties WHERE status = 'refunded'), '退款有流水');
END $$;

-- ── 权限与约束 ──
SET ROLE service_role;
SELECT wbt.expect_error($$SELECT billing.award_wish_bounty('e1000000-0000-4000-8000-000000000001','[]'::jsonb,'auto',NULL)$$, '42501');
SELECT wbt.expect_error($$SELECT billing.hold_wish_bounty('e1000000-0000-4000-8000-000000000009','00000000-0000-4000-8000-000000000001',300)$$, '42501');
SELECT wbt.expect_error($$SELECT features.close_due_character_wish_bounties()$$, '42501');
SELECT wbt.expect_error($$SELECT * FROM features.wish_bounty_turns('e1000000-0000-4000-8000-000000000001')$$, '42501');
RESET ROLE;
SET ROLE anon;
DO $$ BEGIN
  BEGIN
    PERFORM features.mutate_character_wish('00000000-0000-4000-8000-000000000001', 'e1000000-0000-4000-8000-000000000001', 'withdraw', '{}');
    RAISE EXCEPTION 'anon should not execute';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;
SELECT wbt.expect_error($$INSERT INTO features.notifications(scope,category,title,body,user_id,is_published,kind,business_key,action_path,metadata)
  VALUES ('personal','interaction','t','b','00000000-0000-4000-8000-000000000001',true,'character_wish_bounty','x',
  '/wishes/e1000000-0000-4000-8000-000000000001','{"wish_id":"e1000000-0000-4000-8000-000000000001","event":"bogus"}')$$, '23514');
SELECT wbt.expect_error($$INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,balance_main,balance_bonus,reference_type)
  VALUES ('00000000-0000-4000-8000-000000000001','wish_bounty_bogus',1,1,0,1,0,'x')$$, '23514');

