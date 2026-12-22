import { Prisma } from '@prisma/client';
import type { WalletSpendingRecord } from '@miniapp/shared';
import { queryRestShapedRows } from '../../lib/db.js';
import type { NumericValue } from './wallet-model.js';
import { mapLlmRefundSpendingRow, toNumber } from './wallet-mapping.js';

export type LedgerRow = {
  id?: string;
  entry_type?: string;
  reference_id: string | null;
  reference_type: string;
  amount: NumericValue;
  main_delta?: NumericValue | null;
  bonus_delta?: NumericValue | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  segment?: 'media' | 'reward' | 'refund' | 'wish';
};

const REWARD_ENTRY_LABELS: Record<string, string> = {
  bio_link_reward: '简介挂链接奖励',
  checkin_bonus: '每日签到奖励',
  vip_bonus: 'VIP 开通赠送',
  invite_reward: '邀请好友奖励',
  community_reward: '加入社群奖励',
  image_plaza_share_reward: '广场分享奖励',
  survey_reward: '问卷填写奖励',
  wish_reward: '心愿奖励',
  creator_reward: '创作激励',
  continuation_share_reward: '续章奖励',
};

export const REWARD_ENTRY_TYPES = Object.keys(REWARD_ENTRY_LABELS);

const ADJUSTMENT_GIFT_LABELS: Record<string, string> = {
  signup_bonus: '新人注册赠送',
  outreach_grant: '官方赠送',
};

export const ADJUSTMENT_GIFT_REFERENCES = Object.keys(ADJUSTMENT_GIFT_LABELS);

const SPENDING_READ_TIMEOUT_MS = 5_000;

/**
 * 单条直连 Postgres UNION ALL 合并原 7 路 wallet_ledger REST 查询（语音/图片/视频/状态/奖励/赠送/退款），
 * 保留每段独立 LIMIT 100 的历史覆盖上限。
 */
export async function listAllLedgerSpending(userId: string): Promise<WalletSpendingRecord[]> {
  let rows: LedgerRow[];
  try {
    rows = await queryRestShapedRows<LedgerRow>(
      Prisma.sql`
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, null::jsonb as metadata, created_at, 'media'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and reference_type = 'voice_usage'
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, null::jsonb as metadata, created_at, 'media'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and reference_type in ('image_generation', 'image_plaza_generation')
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, null::jsonb as metadata, created_at, 'media'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and reference_type in ('media_plaza_video_reserve', 'media_plaza_video_refund')
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, null::jsonb as metadata, created_at, 'media'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and reference_type = 'status_refresh'
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, metadata, created_at, 'reward'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and entry_type = any(${REWARD_ENTRY_TYPES}::text[])
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, metadata, created_at, 'reward'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and entry_type = 'adjustment' and reference_type = any(${ADJUSTMENT_GIFT_REFERENCES}::text[])
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, metadata, created_at, 'refund'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid and entry_type = 'refund' and reference_type = 'wallet_refund' and metadata @> '{"reason":"llm_usage"}'::jsonb
         order by created_at desc limit 100)
        union all
        (select id, entry_type, reference_type, reference_id, amount, main_delta, bonus_delta, null::jsonb as metadata, created_at, 'wish'::text as segment
         from billing.wallet_ledger
         where user_id = ${userId}::uuid
           and (entry_type in ('wish_bounty_hold', 'wish_bounty_award')
             or (entry_type = 'refund' and reference_type = 'wallet_refund' and metadata @> '{"reason":"wish_bounty"}'::jsonb))
         order by created_at desc limit 100)
      `,
      AbortSignal.timeout(SPENDING_READ_TIMEOUT_MS)
    );
  } catch (error) {
    throw new Error('查询媒体消费明细失败', { cause: error });
  }

  const records: WalletSpendingRecord[] = [];
  for (const row of rows) {
    if (row.segment === 'media') {
      records.push(mapMediaSpending(row));
    } else if (row.segment === 'reward') {
      records.push(...mapRewardGrant(row));
    } else if (row.segment === 'wish') {
      records.push(mapWishBounty(row));
    } else if (row.segment === 'refund') {
      records.push(
        mapLlmRefundSpendingRow({
          reference_id: row.reference_id,
          amount: row.amount,
          main_delta: row.main_delta ?? 0,
          bonus_delta: row.bonus_delta ?? 0,
          metadata: row.metadata ?? null,
          created_at: row.created_at,
        })
      );
    }
  }
  return records;
}

function mapMediaSpending(row: LedgerRow): WalletSpendingRecord {
  if (row.reference_type === 'status_refresh') return mapStatusRefresh(row);
  const video = row.reference_type.startsWith('media_plaza_video_');
  const refund = row.reference_type === 'media_plaza_video_refund';
  const reference = row.reference_id ?? row.id;
  const record: WalletSpendingRecord = {
    // Reserve and refund share an attempt reference; give each its own stable React key.
    id: video
      ? `${refund ? 'video-refund' : 'video'}:${reference}`
      : (row.reference_id ?? row.created_at),
    model_id: null,
    model_display_name: video
      ? refund
        ? '视频退款'
        : '视频消费'
      : row.reference_type === 'voice_usage'
        ? '语音消费'
        : '图片消费',
    charged_amount: Math.abs(toNumber(row.amount)),
    status: 'charged',
    finish_reason: null,
    reply_outcome: null,
    status_label: refund ? '已原路退回' : video ? '已预扣' : '已扣费',
    created_at: row.created_at,
    direction: refund ? 'credit' : 'debit',
  };
  if (video) {
    if (row.main_delta != null) record.main_delta = toNumber(row.main_delta);
    if (row.bonus_delta != null) record.bonus_delta = toNumber(row.bonus_delta);
    record.source_label = refund ? '原路退款' : '视频预扣';
    if (refund && row.reference_id) record.refund_of = `video:${row.reference_id}`;
  }
  return record;
}

function mapStatusRefresh(row: LedgerRow): WalletSpendingRecord {
  const record: WalletSpendingRecord = {
    id: `status-refresh:${row.reference_id ?? row.id}`,
    model_id: null,
    model_display_name: '状态更新',
    charged_amount: Math.abs(toNumber(row.amount)),
    status: 'charged',
    finish_reason: null,
    reply_outcome: null,
    status_label: '已扣费',
    created_at: row.created_at,
    direction: 'debit',
  };
  if (row.main_delta != null) record.main_delta = toNumber(row.main_delta);
  if (row.bonus_delta != null) record.bonus_delta = toNumber(row.bonus_delta);
  return record;
}

/** 心愿悬赏：发布时托管扣款、撤回或无人回应退回、作者分到的收入。 */
function mapWishBounty(row: LedgerRow): WalletSpendingRecord {
  const kind =
    row.entry_type === 'wish_bounty_hold'
      ? 'hold'
      : row.entry_type === 'wish_bounty_award'
        ? 'award'
        : 'refund';
  const record: WalletSpendingRecord = {
    id: `wish-${kind}:${row.id ?? row.reference_id ?? row.created_at}`,
    model_id: null,
    model_display_name: { hold: '心愿悬赏', refund: '悬赏退回', award: '悬赏收入' }[kind],
    charged_amount: Math.abs(toNumber(row.amount)),
    status: 'charged',
    finish_reason: null,
    reply_outcome: null,
    status_label: { hold: '平台托管', refund: '已原路退回', award: '已到账' }[kind],
    created_at: row.created_at,
    direction: kind === 'hold' ? 'debit' : 'credit',
  };
  if (row.main_delta != null) record.main_delta = toNumber(row.main_delta);
  if (row.bonus_delta != null) record.bonus_delta = toNumber(row.bonus_delta);
  return record;
}

function mapRewardGrant(row: LedgerRow): WalletSpendingRecord[] {
  const amount = toNumber(row.amount);
  // 仅保留正向入账；过滤负向调账或零额记录，避免误显为赠送。
  if (amount <= 0) return [];
  const entryType = row.entry_type ?? '';
  const displayName =
    entryType === 'adjustment'
      ? ADJUSTMENT_GIFT_LABELS[row.reference_type]
      : REWARD_ENTRY_LABELS[entryType];
  if (!displayName) return [];
  const stableId = row.id ?? row.reference_id ?? row.created_at;
  const record: WalletSpendingRecord = {
    id: `reward:${entryType}:${stableId}`,
    model_id: null,
    model_display_name: displayName,
    charged_amount: amount,
    status: 'charged',
    finish_reason: null,
    reply_outcome: null,
    status_label: formatRewardStatusLabel(entryType, row.metadata ?? null),
    created_at: row.created_at,
    source_label: '奖励赠送',
    direction: 'credit',
  };
  if (row.main_delta != null) record.main_delta = toNumber(row.main_delta);
  if (row.bonus_delta != null) record.bonus_delta = toNumber(row.bonus_delta);
  return [record];
}

function formatRewardStatusLabel(
  entryType: string,
  metadata: Record<string, unknown> | null
): string {
  if (entryType === 'bio_link_reward') {
    const days = Number(metadata?.days);
    if (Number.isInteger(days) && days > 1) return `已领取（${days}天）`;
    return '已领取';
  }
  return '已到账';
}
