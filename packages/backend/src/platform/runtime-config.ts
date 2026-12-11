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

/** Plaza reuses the existing drama account/signing material; OAuth is never a runtime credential. */
export function getVideoStreamConfig() {
  const signing = getDramaStreamSigningConfig();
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
export interface DramaPlaybackCdnConfig {
  tokenKey: string;
  sourceOrigin: string;
  cdnOrigin: string;
  pathPrefix: '/preview-test' | '/production';
}

export function getDramaExperimentConfig() {
  const id = process.env.DRAMA_CDN_EXPERIMENT_ID;
  const key = process.env.DRAMA_CDN_EXPERIMENT_KEY;
  if (!id && !key) return null;
  if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !key || key.length < 32) {
    // Emergency shutdown must still restore Supabase even if the experiment configuration broke.
    if (process.env.DRAMA_CDN_ENABLED !== 'true') return null;
    throw new Error('drama_experiment_config_invalid');
  }
  return {
    id,
    key,
    environment: config.database.target,
    enabled: process.env.DRAMA_CDN_ENABLED === 'true',
  };
}

/** Production requires its own explicit origin configuration; TEST remains isolated. */
export function getDramaPlaybackCdnConfig(): DramaPlaybackCdnConfig | null {
  if (process.env.DRAMA_CDN_ENABLED !== 'true') return null;
  const production = config.database.target === 'production';
  const name = process.env.RAILWAY_ENVIRONMENT_NAME;
  if (production ? name !== 'production' : name !== 'pr-525') return null;
  const expected = production
    ? 'https://wbtsfzozlmurljvglhpn.supabase.co'
    : 'https://zoqelpfhurwehlvypryl.supabase.co';
  const tokenKey = process.env.DRAMA_CDN_TOKEN_KEY;
  const candidate =
    process.env.DRAMA_CDN_BASE_URL || (production ? '' : 'https://stminiappvid20261028.b-cdn.net');
  let origin: URL;
  try {
    origin = new URL(candidate);
  } catch {
    throw new Error('drama_cdn_config_invalid');
  }
  if (
    !tokenKey ||
    (production && (tokenKey.length < 32 || !getDramaExperimentConfig())) ||
    process.env.DEV_AUTH_BYPASS === '1' ||
    process.env.MOCK_AUTH === '1' ||
    config.supabase.url !== expected ||
    origin.protocol !== 'https:' ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash ||
    !origin.hostname.endsWith('.b-cdn.net') ||
    origin.port ||
    (production && origin.hostname === 'stminiappvid20261028.b-cdn.net')
  )
    throw new Error('drama_cdn_config_invalid');
  return {
    tokenKey,
    sourceOrigin: expected,
    cdnOrigin: origin.origin,
    pathPrefix: production ? '/production' : '/preview-test',
  };
}

/** 短剧计时日志里标注的环境与服务端版本，供 Railway 日志导出后按 release 分窗对比。 */
export function getDramaTimingLogContext() {
  const candidate = process.env.RAILWAY_GIT_COMMIT_SHA || process.env.SENTRY_RELEASE || 'unknown';
  return {
    environment: config.database.target,
    release: /^[a-zA-Z0-9_.-]{1,128}$/.test(candidate) ? candidate : 'unknown',
  };
}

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

  const signature = normalizedKeys.join('\u0000');
  const running = entriesInflight.get(signature);
  if (running) return new Map(await running);

  const promise = fetchRuntimeConfigReadBatch(normalizedKeys).finally(() => {
    if (entriesInflight.get(signature) === promise) entriesInflight.delete(signature);
  });
  entriesInflight.set(signature, promise);
  return new Map(await promise);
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
  return new Map(rows.map((row) => [row.key, toEntry(row)]));
}

/** 测试与显式恢复入口；只清理在途引用，不缓存任何配置结果。 */
export function clearRuntimeConfigInflightReads(): void {
  entryInflight.clear();
  entriesInflight.clear();
  pendingReadBatch = null;
}

const streamManifestSchema = z
  .object({
    environment: z.enum(['test', 'production']),
    videos: z
      .array(
        z
          .object({
            dramaId: z.string().uuid(),
            videoId: z.string().uuid(),
            uid: z.string().regex(/^[a-f0-9]{32}$/),
          })
          .strict()
      )
      .length(30),
  })
  .strict();

export function getDramaStreamConfig(retainIdentity = false) {
  if (
    !retainIdentity &&
    (process.env.DRAMA_STREAM_ENABLED !== 'true' || process.env.DRAMA_CDN_ENABLED === 'true')
  )
    return null;
  try {
    const manifest = streamManifestSchema.parse(
      JSON.parse(process.env.DRAMA_STREAM_MANIFEST || '')
    );
    const id = process.env.DRAMA_STREAM_EXPERIMENT_ID || '';
    const key = process.env.DRAMA_STREAM_EXPERIMENT_KEY || '';
    if (
      manifest.environment !== config.database.target ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(id) ||
      key.length < 32 ||
      new Set(manifest.videos.map((v) => v.dramaId)).size !== 30 ||
      new Set(manifest.videos.map((v) => v.videoId)).size !== 30 ||
      new Set(manifest.videos.map((v) => v.uid)).size !== 30
    )
      return null;
    // A valid catalog still owns these videos when the signing credentials are unavailable.
    const signing = getDramaStreamSigningConfig();
    return { ...manifest, id, key, signing };
  } catch {
    return null;
  }
}

/**
 * Signing material for videos whose Stream UID comes from the database (migrated library).
 * Independent of the A/B experiment: no manifest, no enrollment. Invalid or absent => null.
 */
export function getDramaStreamSigningConfig() {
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

/** 短剧总开关：只有显式 'true' 才注册短剧相关路由；默认关闭，避免漏配环境变量时短剧意外上线。 */
export function isDramaEnabled() {
  return process.env.DRAMA_ENABLED === 'true';
}

/**
 * Migration phase switch. Default (unset or anything but 'false') keeps legacy Supabase videos playable.
 * 'false' ends the legacy library: only dramas whose every video is a ready Stream video are listed.
 */
export function isDramaLegacySupabaseEnabled() {
  return process.env.DRAMA_LEGACY_SUPABASE_ENABLED !== 'false';
}

/** Registered Mujian origin only; no Vercel wildcard or user-controlled hostname. */
export function getMujianOrigin(): string {
  return 'https://short-drama-demo-sigma.vercel.app';
}
