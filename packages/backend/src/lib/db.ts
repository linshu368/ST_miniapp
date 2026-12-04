import '../platform/config.js';
import { Prisma, PrismaClient } from '@prisma/client';

import { applyPrismaObservation } from '../platform/observability/prisma.js';
import { untilAborted } from './abort.js';

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error('DATABASE_URL 未配置，无法初始化 PrismaClient');
}

const baseClient = new PrismaClient({
  datasources: {
    db: {
      url: databaseUrl,
    },
  },
});

export const prisma = applyPrismaObservation(baseClient);

/**
 * 直连读取，返回与 PostgREST 同形的行（timestamptz 为 ISO 字符串、numeric 为 number、jsonb 为对象），
 * 原来按 REST 结果写的映射可以原样复用。
 *
 * 为什么不走 supabase-js：*.supabase.co 在 Cloudflare 后面，Railway 新加坡到 Cloudflare 的链路
 * 劣化时每次往返多约 0.3s；Prisma 连的 Supavisor 不经过 Cloudflare，同一时段不受影响。
 * query 里的表必须写全限定名（schema.table）。Prisma 查询不能取消，signal 到点只是调用方不再等。
 */
export async function queryRestShapedRows<T>(query: Prisma.Sql, signal: AbortSignal): Promise<T[]> {
  const rows = await untilAborted(
    prisma.$queryRaw<Array<{ row: T }>>`select to_jsonb(q) as row from (${query}) q`,
    signal
  );
  return rows.map(({ row }) => row);
}
