import type { WalletSpendingRecord } from '@miniapp/shared';
import type { getDomainDb } from '../../lib/supabase.js';
import type { NumericValue } from './wallet-model.js';
import { toNumber } from './wallet-mapping.js';

type LedgerRow = {
  id?: string;
  entry_type?: string;
  reference_id: string | null;
  reference_type: string;
  amount: NumericValue;
  main_delta?: NumericValue | null;
  bonus_delta?: NumericValue | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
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
};

const REWARD_ENTRY_TYPES = Object.keys(REWARD_ENTRY_LABELS);

const ADJUSTMENT_GIFT_LABELS: Record<string, string> = {
  signup_bonus: '新人注册赠送',
  outreach_grant: '官方赠送',
};

const ADJUSTMENT_GIFT_REFERENCES = Object.keys(ADJUSTMENT_GIFT_LABELS);

/** Keep existing per-media history limits; video traffic must not hide voice or image rows. */
/** 状态面板「立即更新」按次扣费也走这里。 */
export async function listMediaSpending(
  db: ReturnType<typeof getDomainDb>,
  userId: string
): Promise<WalletSpendingRecord[]> {
  const segments = await Promise.all([
    readLedger(db, userId, ['voice_usage']),
    readLedger(db, userId, ['image_generation', 'image_plaza_generation']),
    readLedger(db, userId, ['media_plaza_video_reserve', 'media_plaza_video_refund']),
    readLedger(db, userId, ['status_refresh']),
  ]);
  return segments.flat().map(mapMediaSpending);
}

/** 读取常见星尘奖励与赠送入账流水（每类独立限 100 条，排除负向调账与内部合并流水）。 */
export async function listRewardGrants(
  db: ReturnType<typeof getDomainDb>,
  userId: string
): Promise<WalletSpendingRecord[]> {
  const [rewardRows, giftAdjustments] = await Promise.all([
    readRewardLedger(db, userId),
    readGiftAdjustmentLedger(db, userId),
  ]);
  return [...rewardRows, ...giftAdjustments].flatMap(mapRewardGrant);
}

async function readRewardLedger(
  db: ReturnType<typeof getDomainDb>,
  userId: string
): Promise<LedgerRow[]> {
  const { data, error } = await db
    .from('wallet_ledger')
    .select(
      'id,entry_type,reference_type,reference_id,amount,main_delta,bonus_delta,metadata,created_at'
    )
    .eq('user_id', userId)
    .in('entry_type', REWARD_ENTRY_TYPES)
    .order('created_at', { ascending: false })
    .abortSignal(AbortSignal.timeout(5_000))
    .limit(100);
  if (error) throw new Error('查询奖励赠送明细失败', { cause: error });
  return (data ?? []) as LedgerRow[];
}

async function readGiftAdjustmentLedger(
  db: ReturnType<typeof getDomainDb>,
  userId: string
): Promise<LedgerRow[]> {
  const { data, error } = await db
    .from('wallet_ledger')
    .select(
      'id,entry_type,reference_type,reference_id,amount,main_delta,bonus_delta,metadata,created_at'
    )
    .eq('user_id', userId)
    .eq('entry_type', 'adjustment')
    .in('reference_type', ADJUSTMENT_GIFT_REFERENCES)
    .order('created_at', { ascending: false })
    .abortSignal(AbortSignal.timeout(5_000))
    .limit(100);
  if (error) throw new Error('查询奖励赠送明细失败', { cause: error });
  return (data ?? []) as LedgerRow[];
}

async function readLedger(
  db: ReturnType<typeof getDomainDb>,
  userId: string,
  referenceTypes: string[]
): Promise<LedgerRow[]> {
  const { data, error } = await db
    .from('wallet_ledger')
    .select('id,reference_type,reference_id,amount,main_delta,bonus_delta,created_at')
    .eq('user_id', userId)
    .in('reference_type', referenceTypes)
    .order('created_at', { ascending: false })
    .abortSignal(AbortSignal.timeout(5_000))
    .limit(100);
  if (error) throw new Error('查询媒体消费明细失败', { cause: error });
  return (data ?? []) as LedgerRow[];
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
