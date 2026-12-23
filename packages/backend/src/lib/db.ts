import '../platform/config.js';
import { Prisma, PrismaClient } from '@prisma/client';

import { applyPrismaObservation } from '../platform/observability/prisma.js';
import { untilAborted } from './abort.js';

type ObservedPrismaClient = ReturnType<typeof applyPrismaObservation>;

let prismaInstance: ObservedPrismaClient | null = null;

function getPrismaClient(): ObservedPrismaClient {
  if (prismaInstance) return prismaInstance;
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
  prismaInstance = applyPrismaObservation(baseClient);
  return prismaInstance;
}

/** 延迟初始化：避免无 DATABASE_URL 的纯单测仅因导入仓储模块就在顶层崩溃。 */
export const prisma: ObservedPrismaClient = new Proxy({} as ObservedPrismaClient, {
  get(_target, prop, receiver) {
    const client = getPrismaClient();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === 'function' ? value.bind(client) : value;
  },
});

/**
 * 直连读取，返回与 PostgREST 同形的行（timestamptz 为 ISO 字符串、numeric 为 number、jsonb 为对象），
 * 原来按 REST 结果写的映射可以原样复用。
 *
 * 为什么不走 supabase-js：*.supabase.co 在 Cloudflare 后面，Railway 新加坡到 Cloudflare 的链路
 * 劣化时每次往返多约 0.3s；Prisma 连的 Supavisor 不经过 Cloudflare，同一时段不受影响。
 * query 里的表必须写全限定名（schema.table）。Prisma 查询不能取消，signal 到点只是调用方不再等。
 * 用 CTE 而不是子查询包裹：insert/update/delete ... returning 只能放在顶层 WITH 里，放进 from (...) 会报 42601。
 * 语法边界（由 `pnpm lint:raw-sql` 静态门禁守护）：
 * - 允许：SELECT、只读嵌套 WITH ... SELECT、顶层 INSERT/UPDATE/DELETE ... RETURNING；
 * - 禁止：末尾分号 `;`、无 RETURNING 的写语句（改用 prisma.$executeRaw）、嵌套 WITH 内含写语句（PostgreSQL 报 0A000）。
 */
export async function queryRestShapedRows<T>(query: Prisma.Sql, signal: AbortSignal): Promise<T[]> {
  const rows = await untilAborted(
    prisma.$queryRaw<Array<{ row: T }>>`with q as (${query}) select to_jsonb(q) as row from q`,
    signal
  );
  return rows.map(({ row }) => row);
}

/** 与 PostgREST 报错同形：code 为 SQLSTATE（拿不到时为 null），message 为数据库原文，details 为 DETAIL（没有则缺省）。 */
export interface DbFunctionError {
  code: string | null;
  message: string;
  details?: string;
  /** 数据库函数用 HINT 区分同一 SQLSTATE 下的不同业务原因（如续章的 turns_not_enough / cover_required） */
  hint?: string;
  cause: unknown;
}

export type DbFunctionResult<T> =
  | { data: T | null; error: null }
  | { data: null; error: DbFunctionError };

/**
 * 直连调用数据库函数，结果与 supabase-js `.rpc()` 同形（{ data, error }），调用方原有的
 * SQLSTATE 判定（session_busy、P0404、余额不足等）不用改。call 是带全限定名和参数类型的函数调用。
 * 返回 void 的函数传 returnsVoid：Prisma 的 $queryRaw 不能反序列化 void 列，要走 $executeRaw。
 * 写入型函数超时后库里可能已提交，和 REST 中止请求时一样，由调用方按原来的语义处理。
 */
export async function callDbFunction<T>(
  call: Prisma.Sql,
  signal: AbortSignal,
  options?: { returnsVoid?: boolean }
): Promise<DbFunctionResult<T>> {
  try {
    if (options?.returnsVoid) {
      await untilAborted(prisma.$executeRaw`select ${call}`, signal);
      return { data: null, error: null };
    }
    const rows = await untilAborted(
      prisma.$queryRaw<Array<{ result: T | null }>>`select ${call} as result`,
      signal
    );
    return { data: rows[0]?.result ?? null, error: null };
  } catch (cause) {
    return { data: null, error: toDbFunctionError(cause) };
  }
}

/**
 * Prisma 把 raw 查询的数据库报错包在 P2010 里，meta.message 是拼好的一段文本：
 * "ERROR: <message>\nDETAIL: <detail>\nHINT: <hint>"（后两段有才出现）。
 * 必须拆回 message / details 才与 PostgREST 一致：余额不足靠 message 全等识别、靠 details 取所需与可用星尘，
 * 不拆会被当成未知故障，用户看到 500 而不是余额不足。
 */
export function toDbFunctionError(cause: unknown): DbFunctionError {
  const source = cause as { code?: unknown; meta?: { code?: unknown; message?: unknown } } | null;
  if (source?.code === 'P2010' && typeof source.meta?.code === 'string') {
    const text = typeof source.meta.message === 'string' ? source.meta.message : '';
    const hint = /\nHINT: ([\s\S]*)$/.exec(text)?.[1];
    const [head = '', detail] = text
      .replace(/^ERROR:\s*/, '')
      .replace(/\nHINT: [\s\S]*$/, '')
      .split(/\nDETAIL: ([\s\S]*)/);
    return {
      code: source.meta.code,
      message: head,
      ...(detail === undefined ? {} : { details: detail }),
      ...(hint === undefined ? {} : { hint }),
      cause,
    };
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return { code: null, message, cause };
}
