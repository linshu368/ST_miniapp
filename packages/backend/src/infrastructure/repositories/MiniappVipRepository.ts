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

  /** 最近一次开通/续费的时间（畅聊开通礼从这里算）；走 (user_id, granted_at DESC) 索引 */
  async readLatestGrantAt(userId: string): Promise<string | null> {
    const rows = await queryRestShapedRows<{ granted_at: string | null }>(
      Prisma.sql`
        select granted_at
        from billing.vip_purchase_grants
        where user_id = ${userId}::uuid
        order by granted_at desc
        limit 1
      `,
      AbortSignal.timeout(VIP_READ_TIMEOUT_MS)
    ).catch((error: unknown) => {
      throw new Error(`查询 VIP 开通记录失败：${(error as Error).message}`, { cause: error });
    });
    const grantedAt = rows[0]?.granted_at;
    return typeof grantedAt === 'string' ? grantedAt : null;
  }

  /**
   * 记录查看 VIP 入口。首次查看时间（first_at）写入后不再变，重装也不能把角标写回来。
   */
  async markEntryViewed(userId: string, seenAt: string): Promise<void> {
    await this.marks.touch(userId, USER_MARK_KEYS.vipEntrySeen, seenAt);
  }
}
