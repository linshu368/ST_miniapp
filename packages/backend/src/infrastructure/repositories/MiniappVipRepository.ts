import { Prisma } from '@prisma/client';
import { queryRestShapedRows } from '../../lib/db.js';
import { isVipPlanId, type VipPlanId } from '@miniapp/shared';
import { USER_MARK_KEYS, UserMarksRepository } from './UserMarksRepository.js';

const VIP_READ_TIMEOUT_MS = 5_000;

export interface VipStatusSnapshot {
  valid_from: string | null;
  valid_until: string | null;
  last_plan_id: VipPlanId | null;
  entry_seen_at: string | null;
}

export interface LatestVipGrant {
  grantedAt: string;
  /** 临期续费才有：送的畅聊天数（订单快照） */
  renewal: { freeChatDays: number } | null;
}

interface MembershipRow {
  valid_from: string;
  valid_until: string;
  last_plan_id: string;
}

export class MiniappVipRepository {
  private readonly marks = new UserMarksRepository();

  async readSnapshot(userId: string): Promise<VipStatusSnapshot> {
    // 每轮对话解析模型都要读：走直连，不受 Cloudflare 链路劣化影响（见 lib/db.ts）。
    const [memberships, entrySeen] = await Promise.all([
      queryRestShapedRows<MembershipRow>(
        Prisma.sql`select valid_from, valid_until, last_plan_id
          from billing.vip_memberships where user_id = ${userId}::uuid`,
        AbortSignal.timeout(VIP_READ_TIMEOUT_MS)
      ).catch((error: unknown) => {
        throw new Error(`查询 VIP 会员失败：${(error as Error).message}`, { cause: error });
      }),
      this.marks.readOne(userId, USER_MARK_KEYS.vipEntrySeen),
    ]);

    const membership = memberships[0] ?? null;
    const entrySeenAt = entrySeen?.first_at ?? null;
    if (!membership) {
      return {
        valid_from: null,
        valid_until: null,
        last_plan_id: null,
        entry_seen_at: entrySeenAt,
      };
    }
    return {
      valid_from: membership.valid_from,
      valid_until: membership.valid_until,
      // 下线的周卡（个别早已过期的历史记录）按没有套餐处理
      last_plan_id: isVipPlanId(membership.last_plan_id) ? membership.last_plan_id : null,
      entry_seen_at: entrySeenAt,
    };
  }

  /** 会员到期时间；没开过为 null */
  async readValidUntil(userId: string): Promise<string | null> {
    const rows = await queryRestShapedRows<{ valid_until: string | null }>(
      Prisma.sql`select valid_until from billing.vip_memberships where user_id = ${userId}::uuid limit 1`,
      AbortSignal.timeout(VIP_READ_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询 VIP 会员失败：${(error as Error).message}`, { cause: error });
    });
    const validUntil = rows[0]?.valid_until;
    return typeof validUntil === 'string' ? validUntil : null;
  }

  /**
   * 最近一次开通/续费（畅聊开通礼从这里算）；走 (user_id, granted_at DESC) 索引，再按主键取订单上的
   * 临期续费快照（vip_renewal / vip_free_chat_days，20261218_vip_renewal_discount.sql）。
   */
  async readLatestGrant(userId: string): Promise<LatestVipGrant | null> {
    const rows = await queryRestShapedRows<{
      granted_at: string | null;
      vip_renewal: boolean | null;
      vip_free_chat_days: number | null;
    }>(
      Prisma.sql`
        select g.granted_at, o.vip_renewal, o.vip_free_chat_days
        from billing.vip_purchase_grants g
        left join billing.payment_orders o on o.id = g.order_id
        where g.user_id = ${userId}::uuid
        order by g.granted_at desc
        limit 1
      `,
      AbortSignal.timeout(VIP_READ_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询 VIP 开通记录失败：${(error as Error).message}`, { cause: error });
    });
    const row = rows[0];
    if (!row || typeof row.granted_at !== 'string') return null;
    const days = Number(row.vip_free_chat_days);
    return {
      grantedAt: row.granted_at,
      renewal:
        row.vip_renewal === true && Number.isInteger(days) && days > 0
          ? { freeChatDays: days }
          : null,
    };
  }

  /**
   * 记录查看 VIP 入口。首次查看时间（first_at）写入后不再变，重装也不能把角标写回来。
   */
  async markEntryViewed(userId: string, seenAt: string): Promise<void> {
    await this.marks.touch(userId, USER_MARK_KEYS.vipEntrySeen, seenAt);
  }
}
