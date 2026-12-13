/**
 * backend / features / growth / invite-rewards.ts
 *
 * 拉新奖励挂点（2026-12-10 起送邀请人免费畅聊）：新人聊满 3 轮、新人首次付费。
 *
 * 两段式：traffic.check_* 只读判定 → 后端算邀请人「畅聊连续开放到哪」作顺延起点 → traffic.grant_invite_reward
 * 在库里锁关系、复判、记台账、发畅聊、写消息。顺延起点要读免费畅聊配置与 VIP/进群/新人体验等事实，
 * 这些判定只在后端，所以不能在库里一步发完。
 *
 * 本模块的函数一律不向外抛异常：奖励是附加收益，不能让它的失败变成主链路
 * （结算、支付入账、绑定邀请）的失败。
 */

import type { FastifyBaseLogger } from 'fastify';
import { getDomainDb } from '../../lib/supabase.js';
import { readFreeChatCoveredUntil } from '../free-zone/covered-until.js';

export interface InviteRewardLogger {
  biz: Pick<FastifyBaseLogger, 'info'>;
  sys: Pick<FastifyBaseLogger, 'warn' | 'error'>;
}

type InviteRewardRuleKey = 'invitee_chat_rounds' | 'invitee_first_paid';

interface CheckRow {
  status: string;
  inviter_user_id: string | null;
  free_chat_days: number | null;
}

interface GrantRow {
  status: string;
  inviter_user_id: string | null;
  free_chat_hours: number | null;
  ends_at: string | null;
}

/** settle 链路只有 FastifyBaseLogger，按 biz/sys 补上 kind。 */
export function inviteRewardLogger(log: FastifyBaseLogger): InviteRewardLogger {
  return { biz: log.child({ kind: 'biz' }), sys: log.child({ kind: 'sys' }) };
}

/** 新人聊满门槛轮次（配置 threshold_rounds，默认 3）：每轮结算后、以及绑定成功后各调一次。 */
export function checkInviteChatRoundsReward(
  inviteeUserId: string,
  log: InviteRewardLogger
): Promise<void> {
  return runInviteFreeChatReward(
    { ruleKey: 'invitee_chat_rounds', inviteeUserId, orderId: null },
    log
  );
}

/** 新人首次付费：任一入账路径完成后无条件调一次，是否首付由库里判定。 */
export function checkInviteFirstPaidReward(
  input: { userId: string; orderId: string },
  log: InviteRewardLogger
): Promise<void> {
  return runInviteFreeChatReward(
    { ruleKey: 'invitee_first_paid', inviteeUserId: input.userId, orderId: input.orderId },
    log
  );
}

async function runInviteFreeChatReward(
  input: { ruleKey: InviteRewardRuleKey; inviteeUserId: string; orderId: string | null },
  log: InviteRewardLogger
): Promise<void> {
  const { ruleKey, inviteeUserId, orderId } = input;
  const eventRef = orderId ?? inviteeUserId;
  const failed = (err: unknown, stage: 'check' | 'grant') =>
    log.sys.error(
      { event: 'invite.free_chat.check_failed', err, inviteeUserId, ruleKey, eventRef, stage },
      '拉新送畅聊失败'
    );

  try {
    const traffic = getDomainDb('traffic');
    const { data, error } =
      ruleKey === 'invitee_first_paid'
        ? await traffic.rpc('check_invite_first_paid_reward', {
            p_invitee_user_id: inviteeUserId,
            p_order_id: orderId,
          })
        : await traffic.rpc('check_invite_chat_rounds_reward', {
            p_invitee_user_id: inviteeUserId,
          });
    if (error) return failed(error, 'check');
    const check = (data as CheckRow[] | null)?.[0];
    if (check?.status !== 'eligible' || !check.inviter_user_id) return;

    const { extendFrom, degraded } = await readExtendFrom(check.inviter_user_id, log, eventRef);
    const granted = await traffic.rpc('grant_invite_reward', {
      p_rule_key: ruleKey,
      p_invitee_user_id: inviteeUserId,
      p_order_id: orderId,
      p_extend_from: extendFrom,
    });
    if (granted.error) return failed(granted.error, 'grant');
    const row = (granted.data as GrantRow[] | null)?.[0];
    if (row?.status !== 'granted') return;
    log.biz.info(
      {
        event: 'invite.free_chat.granted',
        inviterUserId: row.inviter_user_id,
        inviteeUserId,
        ruleKey,
        eventRef,
        freeChatHours: Number(row.free_chat_hours),
        endsAt: row.ends_at,
        extendFromDegraded: degraded,
      },
      '拉新送畅聊已发放'
    );
  } catch (err) {
    failed(err, 'check');
  }
}

/**
 * 读邀请人畅聊连续开放的终点作顺延起点。读失败不放弃发奖：传 null，库里仍会接在已有延长之后，
 * 最坏只与新人体验 / 畅聊日这类按规则开放的时段重叠一段。
 */
async function readExtendFrom(
  inviterUserId: string,
  log: InviteRewardLogger,
  eventRef: string
): Promise<{ extendFrom: string | null; degraded: boolean }> {
  try {
    const coveredUntil = await readFreeChatCoveredUntil({ id: inviterUserId }, new Date());
    return {
      extendFrom: coveredUntil === null ? null : new Date(coveredUntil).toISOString(),
      degraded: false,
    };
  } catch (err) {
    log.sys.warn(
      { event: 'invite.free_chat.extend_from_degraded', err, inviterUserId, eventRef },
      '读邀请人畅聊开放时段失败，按已有延长顺延'
    );
    return { extendFrom: null, degraded: true };
  }
}
