import { isStreamPrivateKeyValid } from '../lib/stream-signing.js';
import { observation } from './observability/runtime.js';
/**
 * backend / platform / runtime-config.ts
 *
 * app_core.runtime_config 的统一读取入口。
 *
 * 实现原样来自 model-tiers.ts（llm_model_catalog / llm_pricing_config 的读法），M2 需要读
 * 平台规则三件套时提取到这里共用，避免同一张表长出第二套读法。调用方各自负责校验、缓存
 * 与兜底——version 字段就是给缓存判活用的（见 shouldReuseCatalogCache）。
 */

import { untilAborted } from '../lib/abort.js';
import { prisma } from '../lib/db.js';
import { z } from 'zod';
import { config } from './config.js';
import { androidPaymentPreset, productOrigins, webPaymentPreset } from './web-config-validation.js';

/** Product credentials have a separate, exact origin allowlist from the Admin UI. */
export function getProductAuthConfig() {
  const origins = productOrigins(process.env.WEB_AUTH_ORIGINS || '');
  return {
    emailEnabled: process.env.WEB_EMAIL_AUTH_ENABLED === 'true' && origins.length > 0,
    origins,
    reservedEmails: config.adminCli.allowedEmails,
    telegramEnabled: process.env.WEB_TELEGRAM_AUTH_ENABLED === 'true',
    telegramClientId: process.env.WEB_TELEGRAM_CLIENT_ID || '',
    telegramClientSecret: process.env.WEB_TELEGRAM_CLIENT_SECRET || '',
    telegramCallback: process.env.WEB_TELEGRAM_CALLBACK_URL || '',
    stateKey: process.env.WEB_AUTH_STATE_KEY || '',
    webPaymentEnabled: process.env.WEB_PAYMENT_ENABLED === 'true',
    webPaymentReturn: process.env.WEB_PAYMENT_RETURN_URL || '',
    webOrigin: process.env.WEB_ORIGIN || '',
    androidPaymentEnabled: process.env.ANDROID_PAYMENT_ENABLED === 'true',
    androidPaymentReturn: process.env.ANDROID_PAYMENT_RETURN_URL || '',
  };
}

export const getWebPaymentConfig = () => webPaymentPreset(getProductAuthConfig());
export const getAndroidPaymentConfig = () => androidPaymentPreset(getProductAuthConfig());
/** CI 自动发布 Android OTA 内部共享密钥；至少 32 字符，未配置或过短按 fail-closed 视为禁用。 */
export const getAndroidOtaPublishSecret = (): string | null => {
  const secret = process.env.ANDROID_OTA_PUBLISH_SECRET?.trim() || '';
  return secret.length >= 32 ? secret : null;
};

/** Plaza Stream account + signing material; OAuth is never a runtime credential. */
export function getVideoStreamConfig() {
  const signing = getStreamSigningConfig();
  const { accountId, apiToken } = getCloudflareManagementConfig();
  if (
    !signing ||
    !/^[a-f0-9]{32}$/.test(accountId) ||
    !apiToken.trim() ||
    !isStreamPrivateKeyValid(signing.privateKey)
  )
    return null;
  return {
    ...signing,
    accountId,
    apiToken,
    environment: config.database.target,
    encodeDeadlineSeconds: 1200,
  };
}

/** Reuses the management token already configured locally by the operator. */
export function getCloudflareManagementConfig() {
  return {
    accountId: process.env.CLOUDFLARE_ACCOUNT_ID || '',
    apiToken: process.env.CLOUDFLARE_API_TOKEN || process.env.VIDEO_STREAM_API_TOKEN || '',
  };
}

/** Deployment-only log alerts: disabling does not initialize any database-backed alert policy. */
export function getLogAlertSettings() {
  return { ...config.alerting.logs, webhookUrl: config.alerting.feishuWebhookUrl };
}
import {
  LLM_PROVIDER_CAPABILITIES,
  llmProviderKeyEnv,
  type LlmKeySlot,
  type LlmModelProvider,
  type RelayProvider,
} from '@miniapp/shared';
import { normalizeRelayBaseUrl } from './relay-provider-urls.js';
export interface LlmProviderRuntimeConfig {
  baseUrl: string;
  apiKey: string;
}

/**
 * Provider credentials stay in backend runtime config; catalogs only store public provider IDs.
 * keySlot 只对中转类供应商有意义：secondary 读 `<apiKeyEnv>_2`，读不到就是空（调用方报缺 key），
 * 绝不回退到 default——否则漏配时会悄悄用错账号、账单对不上。
 */
export function getLlmProviderRuntimeConfig(
  provider: LlmModelProvider,
  keySlot: LlmKeySlot = 'default'
): LlmProviderRuntimeConfig {
  switch (provider) {
    case 'packy':
    case 'onexmodel':
    case 'apipaths': {
      const capability = LLM_PROVIDER_CAPABILITIES[provider];
      return {
        baseUrl: normalizeRelayBaseUrl(
          process.env[capability.baseUrlEnv!] || capability.defaultBaseUrl,
          'inference'
        ),
        apiKey: process.env[llmProviderKeyEnv(provider, keySlot)]?.trim() || '',
      };
    }
    case 'openrouter':
      return {
        baseUrl: process.env.LLM_UPSTREAM_URL || 'https://openrouter.ai/api/v1',
        apiKey: process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || '',
      };
    case 'venice':
      return {
        baseUrl: process.env.VENICE_API_BASE_URL || 'https://api.venice.ai/api/v1',
        apiKey: process.env.VENICE_API_KEY || '',
      };
    case 'surplus':
      return {
        baseUrl: process.env.SURPLUS_API_BASE_URL || 'https://api.surplusintelligence.ai/v1',
        apiKey: process.env.SURPLUS_API_KEY || '',
      };
  }
}

/** Management credentials must never be used by the inference transport. Preserve deployed spelling. */
export function getRelayManagementConfig(provider: RelayProvider) {
  // apipaths has no system token: its cost lookup uses the inference Key's own log, never a management API.
  if (provider === 'apipaths') return { baseUrl: '', apiKey: '', userId: '' };
  const prefix = provider === 'packy' ? 'PACKY' : 'ONEXM';
  const base = process.env[`${prefix}_API_SECRET_BASE`]?.trim();
  const apiKey = process.env[`${prefix}_API_SECRET_KEY`]?.trim() || '';
  const userId = process.env[`${prefix}_API_SECRET_USERT_ID`]?.trim() || '';
  return {
    baseUrl: base ? normalizeRelayBaseUrl(base, 'management') : '',
    apiKey,
    userId: /^[1-9]\d{0,14}$/.test(userId) ? userId : '',
  };
}

/** Local optional proxy, matching Venice's opt-in behavior; production defaults to direct egress. */
export function getRelayProxyUrl(provider: RelayProvider): string {
  if (provider === 'apipaths') return '';
  return (
    process.env[provider === 'packy' ? 'PACKY_HTTPS_PROXY' : 'ONEXM_HTTPS_PROXY']?.trim() || ''
  );
}

export interface RuntimeConfigEntry {
  value: unknown;
  /** 长文本类配置存这一列，JSON 类配置为 NULL（见 migrations 019 / 057 / 071 的存法） */
  textValue: string | null;
  version: number;
}

const SELECT_COLUMNS = { key: true, value: true, text_value: true, version: true } as const;
const HOT_READ_TIMEOUT_MS = 5_000;

/**
 * 配置几乎每个请求都要读，走 Prisma 直连而不是 Supabase REST：
 * REST 经过 Cloudflare，链路劣化时每次往返多约 0.3s（详见 lib/db.ts queryRestShapedRows）。
 */
function readConfigRows(keys: readonly string[], signal?: AbortSignal) {
  const work = prisma.miniappRuntimeConfig.findMany({
    where: { key: { in: [...keys] } },
    select: SELECT_COLUMNS,
  });
  return signal ? untilAborted(work, signal) : work;
}
const entryInflight = new Map<string, Promise<RuntimeConfigEntry | null>>();
const entriesInflight = new Map<string, Promise<Map<string, RuntimeConfigEntry>>>();
const RUNTIME_CONFIG_CACHE_TTL_MS = 10_000;
const RUNTIME_CONFIG_CACHE_MAX_SIZE = 256;
const entryCache = new Map<string, { expiresAt: number; entry: RuntimeConfigEntry | null }>();

function readCachedEntry(
  key: string,
  now: number
): { hit: true; entry: RuntimeConfigEntry | null } | { hit: false } {
  const cached = entryCache.get(key);
  if (!cached) return { hit: false };
  if (cached.expiresAt <= now) {
    entryCache.delete(key);
    return { hit: false };
  }
  return { hit: true, entry: cached.entry };
}

function writeCachedEntry(key: string, entry: RuntimeConfigEntry | null, now: number): void {
  if (entryCache.size >= RUNTIME_CONFIG_CACHE_MAX_SIZE && !entryCache.has(key)) {
    const oldest = entryCache.keys().next().value;
    if (oldest) entryCache.delete(oldest);
  }
  entryCache.set(key, { expiresAt: now + RUNTIME_CONFIG_CACHE_TTL_MS, entry });
}

function toEntry(row: {
  value: unknown;
  text_value: unknown;
  version: unknown;
}): RuntimeConfigEntry {
  return {
    value: row.value,
    textValue: typeof row.text_value === 'string' ? row.text_value : null,
    version: typeof row.version === 'number' ? row.version : 0,
  };
}

export class RuntimeConfigReadError extends Error {
  readonly key: string;

  constructor(key: string, cause: unknown) {
    super(`runtime config read failed: ${key}`);
    this.name = 'RuntimeConfigReadError';
    this.key = key;
    this.cause = cause;
  }
}

/**
 * 读取失败时抛出，而不是当成缺失。提醒写入用它做 fail closed，
 * 避免把数据库故障误读成“开关不存在所以关闭”之外还吞掉原始错误。
 */
export async function fetchRuntimeConfigEntryStrict(
  key: string,
  signal?: AbortSignal
): Promise<RuntimeConfigEntry | null> {
  let rows: Awaited<ReturnType<typeof readConfigRows>>;
  try {
    rows = await readConfigRows([key], signal);
  } catch (error) {
    throw new RuntimeConfigReadError(key, error);
  }
  return rows[0] ? toEntry(rows[0]) : null;
}

export async function fetchRuntimeConfigEntry(
  key: string,
  signal?: AbortSignal
): Promise<RuntimeConfigEntry | null> {
  // 调用方自带 signal 时必须保持取消隔离，不能让一个请求中止其他消费者。
  if (signal) return fetchRuntimeConfigEntryDirect(key, signal);

  const cached = readCachedEntry(key, Date.now());
  if (cached.hit) return cached.entry;

  const running = entryInflight.get(key);
  if (running) return running;

  const promise = fetchRuntimeConfigReadBatch([key])
    .then((entries) => entries.get(key) ?? null)
    .finally(() => {
      if (entryInflight.get(key) === promise) entryInflight.delete(key);
    });
  entryInflight.set(key, promise);
  return promise;
}

async function fetchRuntimeConfigEntryDirect(
  key: string,
  signal?: AbortSignal
): Promise<RuntimeConfigEntry | null> {
  try {
    const [row] = await readConfigRows([key], signal);
    return row ? toEntry(row) : null;
  } catch (error) {
    observation.emit(
      'config.read_failed',
      'config.config',
      { outcome: 'degraded', outcome_known: false, err: error },
      'warn'
    );
    return null;
  }
}

/**
 * 一次取多个 key，缺失的 key 不出现在返回的 Map 里。
 * 热路径上要同时读三个平台规则 key，逐个查会多两个往返。
 *
 * 默认 5s 上限：这是几乎每个生成/计费请求都会走的读，失败时本就返回空 Map 由调用方兜底，
 * 快速失败远好于跟着 PostgREST 挂死一起等几十秒。
 */
export async function fetchRuntimeConfigEntries(
  keys: readonly string[],
  signal?: AbortSignal
): Promise<Map<string, RuntimeConfigEntry>> {
  const normalizedKeys = [...new Set(keys)].sort();
  if (normalizedKeys.length === 0) return new Map();
  if (signal) return fetchRuntimeConfigEntriesDirect(normalizedKeys, signal);

  const now = Date.now();
  const result = new Map<string, RuntimeConfigEntry>();
  const missingKeys: string[] = [];
  for (const key of normalizedKeys) {
    const cached = readCachedEntry(key, now);
    if (cached.hit) {
      if (cached.entry) result.set(key, cached.entry);
    } else {
      missingKeys.push(key);
    }
  }
  if (missingKeys.length === 0) return result;

  const signature = missingKeys.join('\u0000');
  const running = entriesInflight.get(signature);
  if (running) {
    for (const [key, entry] of await running) result.set(key, entry);
    return result;
  }

  const promise = fetchRuntimeConfigReadBatch(missingKeys).finally(() => {
    if (entriesInflight.get(signature) === promise) entriesInflight.delete(signature);
  });
  entriesInflight.set(signature, promise);
  for (const [key, entry] of await promise) result.set(key, entry);
  return result;
}

type RuntimeConfigReadBatch = {
  keys: Set<string>;
  promise: Promise<Map<string, RuntimeConfigEntry>>;
};
let pendingReadBatch: RuntimeConfigReadBatch | null = null;

/** Coalesce independent config readers from the same microtask into one PK query.
 * No result TTL, timer, polling or cross-request mutable-user cache is introduced.
 * Strict reads and caller-owned cancellation always retain their direct path. */
async function fetchRuntimeConfigReadBatch(
  keys: readonly string[]
): Promise<Map<string, RuntimeConfigEntry>> {
  if (!pendingReadBatch) {
    const batchKeys = new Set<string>();
    const batch: RuntimeConfigReadBatch = {
      keys: batchKeys,
      promise: Promise.resolve().then(() => {
        if (pendingReadBatch === batch) pendingReadBatch = null;
        return fetchRuntimeConfigEntriesDirect(
          [...batchKeys].sort(),
          AbortSignal.timeout(HOT_READ_TIMEOUT_MS)
        );
      }),
    };
    pendingReadBatch = batch;
  }
  const batch = pendingReadBatch;
  for (const key of keys) batch.keys.add(key);
  const entries = await batch.promise;
  // A caller sees only its requested keys, even if another reader shared the query.
  return new Map(keys.filter((key) => entries.has(key)).map((key) => [key, entries.get(key)!]));
}

async function fetchRuntimeConfigEntriesDirect(
  keys: readonly string[],
  signal: AbortSignal
): Promise<Map<string, RuntimeConfigEntry>> {
  let rows: Awaited<ReturnType<typeof readConfigRows>>;
  try {
    rows = await readConfigRows(keys, signal);
  } catch (error) {
    observation.emit(
      'config.batch_read_failed',
      'config.config',
      { outcome: 'degraded', outcome_known: false, err: error },
      'warn'
    );
    return new Map();
  }
  const now = Date.now();
  const byKey = new Map(rows.map((row) => [row.key, toEntry(row)]));
  // 仅在数据库读取成功时写入 10s 短缓存；异常分支已在上方返回空 Map，绝不缓存故障。
  for (const key of keys) {
    writeCachedEntry(key, byKey.get(key) ?? null, now);
  }
  return byKey;
}

/** 测试与配置变更恢复入口；同步清理在途引用与短 TTL 缓存。 */
export function clearRuntimeConfigInflightReads(): void {
  entryInflight.clear();
  entriesInflight.clear();
  entryCache.clear();
  pendingReadBatch = null;
}

export const clearRuntimeConfigCache = clearRuntimeConfigInflightReads;

/**
 * Cloudflare Stream 签名播放凭据（影像广场视频用）。环境变量沿用短剧时期的 DRAMA_STREAM_* 名字，
 * Railway 上已配置，改名要同步改部署变量，暂不动。无效或缺失返回 null。
 */
export function getStreamSigningConfig() {
  const host = process.env.DRAMA_STREAM_HOST || '';
  const keyId = process.env.DRAMA_STREAM_KEY_ID || '';
  const privateKey = process.env.DRAMA_STREAM_PRIVATE_KEY || '';
  if (
    !/^customer-[a-zA-Z0-9-]+\.cloudflarestream\.com$/.test(host) ||
    !/^[a-zA-Z0-9_-]+$/.test(keyId) ||
    !privateKey
  )
    return null;
  return { host, keyId, privateKey };
}
