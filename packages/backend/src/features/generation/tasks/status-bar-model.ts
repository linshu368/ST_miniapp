/**
 * 状态面板的模型调用：每 3 轮自动（平台承担，不扣星尘）或玩家手动「立即更新」触发（扣费见 status-refresh-billing.ts）。
 *
 * 两个模型都由运营平台的 status_memory_model_config 配（每次调用现读；没配或配坏用默认值并记 warn），
 * 通道和参数固定在这里。状态栏和记忆栏共用这一套通道；记忆栏首发模型可单独配（memory_primary_model）。
 *
 * - 主通道：Surplus（默认 Gemini 3 Flash，gemini-3-flash-preview），复用 SURPLUS_* 配置，不设价格下限；
 *   思考调到 none（状态更新本质是抽取与累加，不需要长思考）。走流式，从发请求起 4 秒内没出第一个正文字
 *   就立刻放弃、转兜底（用户定：Gemini 卡住不等）；报错、被拦、没写完也直接转兜底。
 * - 兜底：来源由 fallback_provider 定，不跟正文首字兜底（模型目录的 fallback_model_id）走：
 *   状态栏、记忆栏兜底比例高，用更便宜的模型（用户 11-23 定）。
 *   · surplus（默认 deepseek-v4.1-flash-1017）：非流式；供应商设置和畅聊兜底一致（用户 11-27 定，
 *     为复现畅聊 4.4% 的总失败率）：优先供应商只排序、派单方式、价格带、屏蔽渠道都取
 *     free_zone_config.fallback（畅聊没开专用兜底时取它的默认值）；设了折扣底线也一样，够不到就去掉底线再发。
 *   · openrouter（老配置没写 fallback_provider 时）：模型目录 fallback_provider_routes 里给这个模型
 *     配了供应商就按它排，没配由 OpenRouter 自己选。
 *
 * 首发流式、兜底非流式，都有明确超时与响应上限；错误只带错误码（没写完时细分原因，见 unfinishedCode）
 * 和原始结束原因，不附带 prompt 或供应商响应体。
 *
 * 每次真正发出去的调用都记一行成本台账（panel-call-ledger.ts），成功失败都记，看板按它算成本。
 */
import {
  DEFAULT_STATUS_MEMORY_MODEL_CONFIG,
  FreeZoneFallbackSchema,
  STATUS_MEMORY_MODEL_CONFIG_KEY,
  StatusMemoryModelConfigSchema,
  resolveFallbackProviders,
  statusMemoryFallbackProvider,
  statusMemoryPrimaryModel,
  type StatusMemoryModelConfig,
  type StatusMemoryPanel,
} from '@miniapp/shared';
import { Readable, Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fetchModelCatalogSnapshot } from '../../../platform/model-tiers.js';
import { fetchFreeZoneConfig } from '../../free-zone/config.js';
import { observation } from '../../../platform/observability/runtime.js';
import { fetchRuntimeConfigEntry } from '../../../platform/runtime-config.js';
import {
  recordPanelLlmCall,
  type CardAssistCall,
  type PanelCallFacts,
} from '../costs/panel-call-ledger.js';
import {
  freeZoneFallbackRoute,
  sendWithSurplusFloor,
  surplusRouteBody,
  surplusRouteHeaders,
  type SurplusRoute,
} from '../providers/surplus-route.js';
import { createSseTap, forwardToUpstream, resolveProviderUpstream } from '../upstream.js';
import {
  StatusModelError,
  unfinishedCode,
  type StatusModelChannel,
  type UnfinishedSignals,
} from './status-model-error.js';

export {
  StatusModelError,
  unfinishedCode,
  type StatusModelChannel,
  type UnfinishedSignals,
} from './status-model-error.js';

/** 运营没配模型时的主通道模型（Surplus 上的名字）。 */
export const STATUS_MODEL_PRIMARY = DEFAULT_STATUS_MEMORY_MODEL_CONFIG.primary_model;
/** 读运营配置的时限：读不到就用默认模型，不拖慢这次更新。 */
const MODEL_CONFIG_READ_MS = 2_000;

export const STATUS_MODEL_TIMEOUT_MS = 30_000;
/** 主通道首字时限：从发请求起算，过了还没出第一个正文字就转兜底。 */
export const STATUS_PRIMARY_FIRST_TOKEN_MS = 4_000;
const TEMPERATURE = 0.3;

export interface StatusModelLimits {
  timeoutMs: number;
  firstTokenMs: number;
  maxOutputTokens: number;
  maxResponseBytes: number;
  /** 流式多了每个分片的外壳，上限放宽 */
  maxStreamBytes: number;
}
const PANEL_LIMITS: StatusModelLimits = {
  timeoutMs: STATUS_MODEL_TIMEOUT_MS,
  firstTokenMs: STATUS_PRIMARY_FIRST_TOKEN_MS,
  maxOutputTokens: 6_000,
  maxResponseBytes: 131_072,
  maxStreamBytes: 1_000_000,
};

/**
 * 记忆栏首发按模型优先一家供应商（provider_order：只排序、不限定）。
 * 1017 以前用白名单钉 mistral：对方接不住时 Surplus 直接 503，4 秒首字时限也经常超时。
 * 阿里仍由全局 providers_blocked 挡住。不在表里的模型（如 Gemini）不点名。
 */
const SURPLUS_PROVIDER_ORDER: Readonly<Record<string, readonly string[]>> = {
  'deepseek-v4.1-flash-1017': ['deepseek'],
};

const readString = (value: unknown) => (typeof value === 'string' ? value.slice(0, 64) : null);

export interface StatusModelMessages {
  system: string;
  user: string;
}

export interface StatusModelResult {
  content: string;
  channel: StatusModelChannel;
  model: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

const tokenCount = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;

/** 记下 token 用量（OpenAI 兼容的 usage）；没有就留空，成本靠事后按 id 查。 */
function captureUsage(facts: PanelCallFacts, usage: unknown): void {
  if (!isRecord(usage)) return;
  facts.promptTokens = tokenCount(usage.prompt_tokens) ?? facts.promptTokens;
  facts.completionTokens = tokenCount(usage.completion_tokens) ?? facts.completionTokens;
}

/** 响应头里查成本要用的编号（Surplus 请求号、OpenRouter generation id）。 */
function captureHeaders(facts: PanelCallFacts, response: Response): void {
  facts.httpStatus = response.status;
  facts.generationId = response.headers.get('x-generation-id') ?? facts.generationId;
  if (facts.provider === 'surplus')
    facts.requestId =
      response.headers.get('x-si-request-id') ?? response.headers.get('x-request-id');
}

async function readJson(
  response: Response,
  signal: AbortSignal,
  channel: StatusModelChannel,
  maxBytes: number
): Promise<unknown> {
  if (!response.body) throw new StatusModelError('empty_response', channel);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw new StatusModelError('response_too_large', channel);
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** 只接受完整结束（finish_reason=stop）的回复：被截断的状态栏会丢后面的分区。 */
function readContent(payload: unknown, channel: StatusModelChannel): string {
  if (!isRecord(payload) || !Array.isArray(payload.choices) || payload.choices.length < 1)
    throw new StatusModelError('invalid_response', channel);
  const choice: unknown = payload.choices[0];
  if (!isRecord(choice) || !isRecord(choice.message) || typeof choice.message.content !== 'string')
    throw new StatusModelError('invalid_response', channel);
  if (choice.finish_reason !== 'stop') {
    const signals: UnfinishedSignals = {
      completed: true,
      finishReason: readString(choice.finish_reason),
      nativeFinishReason: readString(choice.native_finish_reason),
      streamError: isRecord(choice.error) ? (readString(choice.error.code) ?? 'error') : null,
    };
    throw new StatusModelError(unfinishedCode(signals), channel, signals);
  }
  const content = choice.message.content.trim();
  if (!content) throw new StatusModelError('empty_content', channel);
  return content;
}

function chatMessages(messages: StatusModelMessages) {
  return [
    { role: 'system', content: messages.system },
    { role: 'user', content: messages.user },
  ];
}

/** 逐块读上游流，超过上限就中止（防供应商异常回超大内容）。 */
async function* boundedStream(body: ReadableStream<Uint8Array>, maxBytes: number) {
  const reader = body.getReader();
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new StatusModelError('response_too_large', 'primary');
      yield chunk.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** 每次调用现读（状态栏、记忆栏几轮才调一次，不缓存）；读不到用默认值，配坏了用默认值并记 warn。 */
async function readModels(signal: AbortSignal): Promise<StatusMemoryModelConfig> {
  const entry = await fetchRuntimeConfigEntry(
    STATUS_MEMORY_MODEL_CONFIG_KEY,
    AbortSignal.any([signal, AbortSignal.timeout(MODEL_CONFIG_READ_MS)])
  );
  if (!entry) return DEFAULT_STATUS_MEMORY_MODEL_CONFIG;
  const parsed = StatusMemoryModelConfigSchema.safeParse(entry.value);
  if (parsed.success) return parsed.data;
  observation.emit(
    'status_memory_model.config_invalid',
    'engine.config',
    {
      outcome: 'degraded',
      outcome_known: false,
      resource: STATUS_MEMORY_MODEL_CONFIG_KEY,
      config_version: entry.version,
    },
    'warn'
  );
  return DEFAULT_STATUS_MEMORY_MODEL_CONFIG;
}

/**
 * 首发路由：只有点名了供应商的模型（记忆栏的 1017）才有。和畅聊兜底是同一个模型时，
 * 跟它用同一条折扣底线和备选供应商：点名那家涨价时换备选，不按原价或加价成交。
 * 屏蔽渠道也读畅聊那份，和兜底一致。
 */
async function surplusPrimaryRoute(model: string): Promise<SurplusRoute | undefined> {
  const order = SURPLUS_PROVIDER_ORDER[model];
  if (!order) return undefined;
  const { fallback, screening } = await fetchFreeZoneConfig();
  const blocked = screening.blocked_providers.length
    ? { blocked: [...screening.blocked_providers] }
    : {};
  if (fallback?.surplus_model !== model || fallback.min_discount_pct === null)
    return { providerOrder: [...order], ...blocked };
  const backup = fallback.backup_provider;
  return {
    providerOrder: [...new Set([...order, ...(backup ? [backup] : [])])],
    ...blocked,
    minDiscountPct: fallback.min_discount_pct,
  };
}

async function callPrimary(
  model: string,
  messages: StatusModelMessages,
  signal: AbortSignal,
  facts: PanelCallFacts,
  limits: StatusModelLimits
): Promise<StatusModelResult> {
  facts.model = model;
  const upstream = resolveProviderUpstream('surplus', model);
  if (!upstream.apiKey) throw new StatusModelError('unconfigured', 'primary');
  const route = await surplusPrimaryRoute(model);
  // 首字计时：第一个正文字到了就停表；到点还没字就中止这次请求。
  const firstToken = new AbortController();
  const timer = setTimeout(() => firstToken.abort(), limits.firstTokenMs);
  const attempt = AbortSignal.any([signal, firstToken.signal]);
  let gotToken = false;
  const abortCode = (fallback: string) =>
    !gotToken && firstToken.signal.aborted
      ? 'first_token_timeout'
      : signal.aborted
        ? 'timeout'
        : fallback;
  try {
    let response: Response;
    try {
      facts.dispatchedAt = new Date();
      response = await sendWithSurplusFloor(route, (active) =>
        forwardToUpstream({
          ...upstream,
          method: 'POST',
          signal: attempt,
          ...(active ? { headers: surplusRouteHeaders(active) } : {}),
          body: JSON.stringify({
            model,
            stream: true,
            temperature: TEMPERATURE,
            max_tokens: limits.maxOutputTokens,
            reasoning: { effort: 'none' },
            ...surplusRouteBody(active),
            messages: chatMessages(messages),
          }),
        })
      );
    } catch {
      throw new StatusModelError(abortCode('transport'), 'primary');
    }
    captureHeaders(facts, response);
    if (!response.ok) {
      await response.body?.cancel();
      throw new StatusModelError('http_' + response.status, 'primary');
    }
    if (!response.body) throw new StatusModelError('empty_response', 'primary');
    const tap = createSseTap({
      onDelta: (text) => {
        if (gotToken || !text) return;
        gotToken = true;
        clearTimeout(timer);
      },
      onEnd: () => undefined,
    });
    try {
      await pipeline(
        Readable.from(boundedStream(response.body, limits.maxStreamBytes)),
        tap,
        new Writable({ write: (_chunk, _encoding, next) => next() }),
        { signal: attempt }
      );
    } catch (error) {
      if (error instanceof StatusModelError) throw error;
      throw new StatusModelError(abortCode('transport'), 'primary');
    } finally {
      // 中途断了也把已经收到的编号、用量记下，成本照样能查
      const partial = tap.snapshot();
      facts.generationId = facts.generationId ?? partial.generationId;
      captureUsage(facts, partial.usage);
    }
    const result = tap.snapshot();
    // 只接受完整结束的回复：被截断、被拦、流中断都转兜底；原因细分见 unfinishedCode
    if (!result.completed || result.finishReason !== 'stop') {
      const signals: UnfinishedSignals = {
        completed: result.completed,
        finishReason: result.finishReason,
        nativeFinishReason: result.nativeFinishReason ?? null,
        streamError: result.streamError ?? null,
      };
      throw new StatusModelError(unfinishedCode(signals), 'primary', signals);
    }
    const content = result.content.trim();
    if (!content) throw new StatusModelError('empty_content', 'primary');
    return { content, channel: 'primary', model };
  } finally {
    clearTimeout(timer);
  }
}

/** 兜底走 Surplus 时的路由：和畅聊兜底同一套（畅聊没开专用兜底就取默认值：mistral 优先、速度优先、价格带 1000%）。 */
async function surplusFallbackRoute() {
  const zone = await fetchFreeZoneConfig();
  return freeZoneFallbackRoute(
    zone.fallback ?? FreeZoneFallbackSchema.parse({}),
    zone.screening.blocked_providers
  );
}

async function callFallback(
  config: StatusMemoryModelConfig,
  messages: StatusModelMessages,
  signal: AbortSignal,
  facts: PanelCallFacts,
  limits: StatusModelLimits
): Promise<StatusModelResult> {
  const model = config.fallback_model;
  const provider = statusMemoryFallbackProvider(config);
  facts.provider = provider;
  facts.model = model;
  const upstream = resolveProviderUpstream(provider, model);
  if (!upstream.apiKey) throw new StatusModelError('unconfigured', 'fallback');
  let extraBody: Record<string, unknown>;
  let route: SurplusRoute | undefined;
  if (provider === 'surplus') {
    route = await surplusFallbackRoute();
    // 思考调到 none，同首发
    extraBody = { reasoning: { effort: 'none' } };
  } else {
    const { catalog } = await fetchModelCatalogSnapshot();
    const providers = resolveFallbackProviders({
      fallback_model_id: model,
      fallback_provider_routes: catalog.fallback_provider_routes,
    });
    extraBody = {
      reasoning: { enabled: false, exclude: true },
      ...(providers ? { provider: { order: [...providers], allow_fallbacks: true } } : {}),
    };
  }
  let response: Response;
  try {
    facts.dispatchedAt = new Date();
    response = await sendWithSurplusFloor(route, (active) =>
      forwardToUpstream({
        ...upstream,
        method: 'POST',
        signal,
        ...(active ? { headers: surplusRouteHeaders(active) } : {}),
        body: JSON.stringify({
          model,
          stream: false,
          temperature: TEMPERATURE,
          max_tokens: limits.maxOutputTokens,
          ...extraBody,
          ...surplusRouteBody(active),
          messages: chatMessages(messages),
        }),
      })
    );
  } catch {
    throw new StatusModelError(signal.aborted ? 'timeout' : 'transport', 'fallback');
  }
  captureHeaders(facts, response);
  if (!response.ok) {
    await response.body?.cancel();
    throw new StatusModelError('http_' + response.status, 'fallback');
  }
  const payload = await readJson(response, signal, 'fallback', limits.maxResponseBytes);
  // 先记编号和用量再校验：被截断、被拦的回复一样花了钱
  if (isRecord(payload)) {
    if (typeof payload.id === 'string' && payload.id) facts.generationId = payload.id;
    captureUsage(facts, payload.usage);
  }
  return { content: readContent(payload, 'fallback'), channel: 'fallback', model };
}

type StatusModelOptions = {
  signal?: AbortSignal;
  /** 默认是状态栏 / 记忆栏的数；写网页这类长输出由调用方放宽 */
  limits?: Partial<StatusModelLimits>;
} & (
  | { panel?: StatusMemoryPanel; trigger: 'auto' | 'manual' }
  /** 借用这条通道的其他任务，台账记到自己的 lane */
  | { task: CardAssistCall }
);

/**
 * 调一次指定通道；默认超时 30 秒，外部信号（请求取消）一并生效。
 * panel 只影响首发选哪个模型（记忆栏可单独配），兜底两者共用；其他任务跟状态栏用同一个首发。
 * trigger 只进成本台账（自动 / 玩家立即更新分开算成本）。
 */
export async function callStatusModel(
  channel: StatusModelChannel,
  messages: StatusModelMessages,
  options: StatusModelOptions
): Promise<StatusModelResult> {
  const limits = { ...PANEL_LIMITS, ...options.limits };
  const timeout = AbortSignal.timeout(limits.timeoutMs);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const purpose =
    'task' in options
      ? { task: options.task }
      : { panel: options.panel ?? 'status', trigger: options.trigger };
  const facts: PanelCallFacts = {
    provider: channel === 'primary' ? 'surplus' : 'openrouter',
    model: '',
    dispatchedAt: null,
    httpStatus: null,
    requestId: null,
    generationId: null,
    promptTokens: null,
    completionTokens: null,
  };
  let endReason = 'completed';
  try {
    const models = await readModels(signal);
    const model = statusMemoryPrimaryModel(models, purpose.panel ?? 'status');
    return channel === 'primary'
      ? await callPrimary(model, messages, signal, facts, limits)
      : await callFallback(models, messages, signal, facts, limits);
  } catch (error) {
    const failure =
      error instanceof StatusModelError
        ? error
        : new StatusModelError(signal.aborted ? 'timeout' : 'unexpected', channel);
    endReason = failure.code;
    throw failure;
  } finally {
    recordPanelLlmCall({ ...facts, ...purpose, role: channel, endReason });
  }
}
