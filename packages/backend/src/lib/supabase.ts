/**
 * backend / lib / supabase.ts
 *
 * Supabase service_role 客户端（绕过 RLS），用于 RPC 与 Prisma 未声明的 schema。
 * Prisma 已声明的三个域（app_core / features / billing）优先走 Prisma。
 *
 * 业务表按归属域分布在九个物理 schema 里（migration 099 + media_plaza M1），所以访问入口是
 * getDomainDb(域名) —— 每次都要显式说出访问哪个域，没有「默认域」这种东西。
 * 归属与跨域豁免见 docs/ARCHITECTURE.md 铁律 8 与 §5.1。
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';
import { config } from '../platform/config.js';
import { observedSupabaseFetch } from './preparation-diagnostics.js';

let _client: SupabaseClient | null = null;

/**
 * PostgREST 请求的全局兜底超时（每次 HTTP 尝试）。
 *
 * 生产上 PostgREST 偶发挂死时，没带 abortSignal 的查询会一直等到网关约 300s 才失败
 * （Sentry：users / runtime_config 的 p50 达 30–60s）。合法的慢请求实测最长约 29s，
 * authenticator 的 statement_timeout 是 120s，所以 30s 之后基本只剩挂死。
 * 这是兜底而非预算：热路径仍应自带更短的 abortSignal，两者取先到者。
 * 注意中止只是客户端放弃等待，服务端的写入可能已经提交——非幂等写入照旧依赖各自的恢复/对账。
 */
const POSTGREST_TIMEOUT_MS = 30_000;

export function getSupabaseClient(): SupabaseClient {
  if (_client) return _client;

  const url = config.supabase.url;
  const key = config.supabase.serviceRoleKey;

  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY 未配置，Bridge 无法初始化 Supabase 客户端'
    );
  }

  _client = createClient(url, key, {
    global: { fetch: observedSupabaseFetch },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    db: {
      timeout: POSTGREST_TIMEOUT_MS,
    },
    realtime: {
      transport: WebSocket as never,
    },
  });

  return _client;
}

/**
 * 归属域对应的物理 schema。
 *
 * 前八域由 migration 099 收口，media_plaza 由独立 M1 迁移加入；cs_platform 已于 20261117 删除。
 * 落位规则见 docs/db/CONTRACT.md，每张表登记在 docs/db/registry.yaml。
 * 一个 repository 横跨多个域时必须显式取多个域客户端，不要图省事共用一个。
 */
export const DOMAIN_SCHEMAS = [
  'app_core',
  'features',
  'experience',
  'billing',
  'admin',
  'traffic',
  'analytics',
  'media_plaza',
  // 业务九域之外的外部域：telegram-video-archive 项目直接对 Supabase 建的短剧归档
  // schema，不经本仓库迁移通道产生，暂未登记进
  // .trellis/spec/database/supabase/schema-and-object-conventions.md 的九域地图（已知缺口，
  // 见 .trellis/tasks/10-21-drama-archive-access/prd.md Open Issue，二期处理）。
  'drama_archive',
] as const;

export type DomainSchema = (typeof DOMAIN_SCHEMAS)[number];

/**
 * 绑定了某个 schema 的 PostgREST 客户端。
 *
 * 写成 ReturnType<...> 而不是让 TS 推断：底层类型来自 @supabase/postgrest-js，
 * 它不是本包的直接依赖，推断出来的类型没法在 .d.ts 里被命名（TS2742）。
 */
export type DomainDb = ReturnType<SupabaseClient['schema']>;

/**
 * 取绑定到某个归属域的 PostgREST 客户端。
 *
 * 参数写死成域名字面量，是为了让「这段代码在读哪个域」在 review 和 grep 时一眼可见。
 * 目标 schema 必须在 PostgREST 的暴露列表里，否则报 PGRST106；
 * 远程库的暴露列表由迁移设置（ALTER ROLE authenticator SET pgrst.db_schemas），
 * 最近一次见 packages/shared/migrations/20261123_db_reorg_p7a_naming_contract.sql。
 */
export function getDomainDb(domain: DomainSchema): DomainDb {
  return getSupabaseClient().schema(domain);
}

/**
 * 释放脚本进程可能创建的 Realtime 连接。
 *
 * 业务查询走 Supabase REST，本身没有可显式关闭的数据库连接池；removeAllChannels()
 * 是 supabase-js 提供的客户端级清理入口。清理后丢弃单例，避免一次性任务残留句柄。
 */
export async function closeSupabaseClient(): Promise<void> {
  if (!_client) return;
  await _client.removeAllChannels();
  _client = null;
}
