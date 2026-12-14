/**
 * backend / features / generation / upstream.ts
 *
 * 上游转发与 SSE tap。这是全仓唯一的聊天 LLM 出口（架构铁律 6），
 * 只有 features/generation/execute.ts 会调它。
 *
 * 调用方自行 drain 响应体，通过 onDelta 把增量重新编码成对话链路的 SSE 事件；
 * tap 只旁听不改字节，chunk 原样向下游输出。
 *
 * 只有见到 `data: [DONE]` 才算正常收流，这是「流中断不扣费」的唯一判据，
 * 因此终态回调必须在 flush 里完成后才放行 callback。
 */

import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import {
  LLM_PROVIDER_CAPABILITIES,
  MAX_CONVERSATION_REASONING_LENGTH,
  isRelayProvider,
  SURPLUS_ALWAYS_BLOCKED_PROVIDERS,
  type LlmKeySlot,
  type LlmModelProvider,
} from '@miniapp/shared';
import { getLlmProviderRuntimeConfig } from '../../platform/runtime-config.js';
import { veniceFetch } from '../../platform/venice-http.js';
import { withUpstreamTiming, type UpstreamTiming } from './upstream-timing.js';
import { observeLlmProviderResponse } from './alerts/provider-alerts.js';
import { clientFetch } from '../../platform/observability/fetch.js';
import { relayProviderFetch } from '../../platform/relay-provider-http.js';

const fetch = clientFetch('generation.transport', 'llm');

const LLM_UPSTREAM_URL = getLlmProviderRuntimeConfig('openrouter').baseUrl;

export const LLM_API_KEY = getLlmProviderRuntimeConfig('openrouter').apiKey;

/** OpenAI 兼容子路径，聊天生成固定打这一条 */
export const CHAT_COMPLETIONS_PATH = '/chat/completions';

export function resolveUpstreamUrl(subPath: string, baseUrl = LLM_UPSTREAM_URL): string {
  return `${baseUrl.replace(/\/+$/, '')}${subPath}`;
}

export function resolveProviderUpstream(
  provider: LlmModelProvider,
  model?: string,
  keySlot?: LlmKeySlot
): {
  provider: LlmModelProvider;
  url: string;
  apiKey: string;
  model?: string;
} {
  const capability = LLM_PROVIDER_CAPABILITIES[provider];
  const runtime = getLlmProviderRuntimeConfig(provider, keySlot);
  const baseUrl = runtime.baseUrl.replace(/\/+$/, '');
  return {
    provider,
    url: resolveUpstreamUrl(capability.chatCompletionsPath, baseUrl),
    apiKey: runtime.apiKey,
    ...(model ? { model } : {}),
  };
}

/**
 * Surplus 全部请求（畅聊、付费聊天、状态栏）统一可靠优先（用户定）：
 * Surplus 默认只挑最便宜的卖家，而卖家大多是小卖家、变动大；可靠优先改为在「最便宜价格往上
 * price_tolerance 以内」的卖家里按近期成功率排。超出价格带的排在后面、不会被剔除；
 * X-Min-Discount 折扣底线和 provider 白名单照常先生效。
 * 价格带以最便宜的达标报价为基准：最低价常是原价的 0.5%，带宽小了只够到十几个同价卖家，
 * 所以显式给 100（贵一倍以内）。文档没公开默认带宽和服务端上限；文档写明读不懂的偏好会被忽略、不报错。
 */
const SURPLUS_ROUTING_HEADERS: Record<string, string> = {
  'X-SI-Route-Objective': 'reliability',
  'X-SI-Route-Tolerance-Pct': '100',
};

/**
 * providers_blocked 按「供应商族名或域名」匹配，行情里的供应商编号不一定认。2026-12-02 实测 glm-5：
 * 写 dashscope-cn、dashscope 仍派给阿里（今天上架的 Surplus 付费模型几乎全落到阿里、角色扮演写到一半被掐），
 * 写域名 dashscope.aliyuncs.com 才避开。国际站域名一并写上：多写一个不存在的域名不会报错。
 */
const SURPLUS_ALWAYS_BLOCKED_HOSTS: readonly string[] = [
  'dashscope.aliyuncs.com',
  'dashscope-intl.aliyuncs.com',
];

/**
 * 所有 Surplus 请求永远屏蔽阿里 dashscope-cn 等（用户 11-26 定：只要是 Surplus 就必须生效）：
 * 在唯一出口给 JSON body 合并 providers_blocked（Surplus 文档：硬拒绝、不会放开），调用方自己的屏蔽取并集。
 * 供应商编号与域名两种写法都发。解析不了的 body 原样发（不会发生：调用方都是 JSON.stringify 的对象）。
 */
export function withSurplusBlockedProviders(body: BodyInit | undefined): BodyInit | undefined {
  if (typeof body !== 'string') return body;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return body;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return body;
  const record = parsed as Record<string, unknown>;
  const existing = Array.isArray(record.providers_blocked)
    ? record.providers_blocked.filter((item): item is string => typeof item === 'string')
    : [];
  const blocked = [
    ...new Set([...existing, ...SURPLUS_ALWAYS_BLOCKED_PROVIDERS, ...SURPLUS_ALWAYS_BLOCKED_HOSTS]),
  ];
  return JSON.stringify({ ...record, providers_blocked: blocked });
}

/** 注入平台真实 API key 后转发。失败原样抛出，由调用方决定是 502 还是 upstream_error。 */
export async function forwardToUpstream(input: {
  url: string;
  method: string;
  body?: BodyInit | undefined;
  signal?: AbortSignal;
  apiKey?: string;
  provider?: LlmModelProvider;
  model?: string;
  timing?: UpstreamTiming;
  /** 供应商专属请求头，比如 Surplus 的 X-Min-Discount */
  headers?: Record<string, string>;
}): Promise<Response> {
  const provider = input.provider ?? 'openrouter';
  const providerFetch = isRelayProvider(provider)
    ? relayProviderFetch(provider, 'generation.transport')
    : fetch;
  const body = provider === 'surplus' ? withSurplusBlockedProviders(input.body) : input.body;
  const forwardHeaders: Record<string, string> = {
    // 调用方可覆盖（畅聊专用兜底按速度排、放宽价格带）
    ...(provider === 'surplus' ? SURPLUS_ROUTING_HEADERS : {}),
    ...input.headers,
    'Content-Type': 'application/json',
    Authorization: `Bearer ${input.apiKey ?? LLM_API_KEY}`,
  };
  if (provider === 'openrouter') {
    forwardHeaders['HTTP-Referer'] = 'http://localhost:3000';
    forwardHeaders['X-Title'] = 'ST_miniAPP';
  }

  // Venice 本地可走 VENICE_HTTPS_PROXY；OpenRouter 等其它上游保持直连。
  const response =
    provider === 'venice'
      ? await withUpstreamTiming(input.timing, () =>
          veniceFetch(input.url, {
            method: input.method,
            headers: forwardHeaders,
            body,
            signal: input.signal,
            duplex: 'half',
          })
        )
      : await withUpstreamTiming(input.timing, () =>
          providerFetch(input.url, {
            method: input.method,
            headers: forwardHeaders,
            body,
            signal: input.signal,
            // @ts-expect-error Node 18+ fetch supports duplex
            duplex: 'half',
          })
        );
  if (input.model) {
    observeLlmProviderResponse({ provider, model: input.model, status: response.status });
  }
  return response;
}

export interface SseTapResult {
  /** 见到 `data: [DONE]` 才为 true；false 即流中断，不扣费 */
  completed: boolean;
  content: string;
  /** 收到的 delta 条数。区分「一个 delta 都没有」和「delta 全是空串」，前者才落 NULL */
  deltaCount: number;
  generationId: string | null;
  finishReason: string | null;
  /**
   * 供应商原始结束原因（OpenRouter 的 choices[0].native_finish_reason，如 Gemini 的 SAFETY）。
   * finish_reason=error 时靠它区分"被内容审核拦截"和"上游中途报错"；只读，不参与任何判定。
   */
  nativeFinishReason?: string | null;
  /** OpenAI-compatible usage from the terminal chunk, when requested by the provider. */
  usage: Record<string, unknown> | null;
  /** Bounded response metadata. choices/content are deliberately excluded. */
  responseMetadata: Record<string, unknown>;
  /**
   * 流内出现过错误块（`data: {"error": …}` 或 choices[0].error）时的错误码。
   * Surplus 断流先发 stream_incomplete 错误块再发 [DONE]，只看 [DONE] 会误判为完整交付。
   */
  streamError?: string | null;
}

/**
 * 明确表示出错的结束原因，见到就可以当场掐断。其他没见过的值可能出现在中间的包里
 * （如空串，后面还有正文），不据此掐断，等关流后再归类。
 */
const FAILED_FINISH_REASONS: ReadonlySet<string> = new Set(['content_filter', 'error']);

export type SseTap = Transform & {
  /** 流被销毁导致 flush 未触发时，调用方仍能取到已累积的状态 */
  snapshot(): SseTapResult;
};

/**
 * 边透传边解析 SSE 的 Transform。chunk 原样向下游输出，不改一个字节。
 *
 * finish_reason 只进 tap 的返回值、不影响转发内容，供收口 chat_history 与计费闸门使用。
 */
export function createSseTap(options: {
  /** 上游响应头已带 x-generation-id 时的初值 */
  generationId?: string | null;
  onDelta?: (delta: string) => void;
  onReasoningDelta?: (delta: string) => void;
  onGenerationId?: (generationId: string) => Promise<void>;
  /**
   * 收到错误块或出错的结束原因时触发一次。等整个网络包处理完才触发：同包里的用量、[DONE] 已经读到，
   * 调用方可以立刻掐断，不用等上游关流。
   */
  onFailed?: () => void;
  onEnd: (result: SseTapResult) => void | Promise<void>;
}): SseTap {
  let generationId = options.generationId ?? null;
  let streamCompleted = false;
  let finishReason: string | null = null;
  let nativeFinishReason: string | null = null;
  let streamError: string | null = null;
  let failureNotified = false;
  let usage: Record<string, unknown> | null = null;
  let responseMetadata: Record<string, unknown> = {};
  const replyChunks: string[] = [];
  const decoder = new StringDecoder('utf8');
  let sseBuffer = '';
  let reasoningLength = 0;
  let structuredReasoningSeen = false;
  let pendingOutput: Array<{ kind: 'content' | 'reasoning'; text: string }> = [];
  const splitter = createLeadingThinkingSplitter({
    onContent: (text) => {
      replyChunks.push(text);
      pendingOutput.push({ kind: 'content', text });
    },
    onReasoning: (text) => {
      if (!structuredReasoningSeen) pendingOutput.push({ kind: 'reasoning', text });
    },
  });
  const forwardPending = (): void => {
    const output = pendingOutput;
    pendingOutput = [];
    for (const part of output) {
      if (tap.destroyed) break;
      if (part.kind === 'content') options.onDelta?.(part.text);
      else if (options.onReasoningDelta && reasoningLength < MAX_CONVERSATION_REASONING_LENGTH) {
        const visible = part.text.slice(0, MAX_CONVERSATION_REASONING_LENGTH - reasoningLength);
        reasoningLength += visible.length;
        if (visible) options.onReasoningDelta(visible);
      }
    }
  };

  const notifyFailed = (): void => {
    const failed = streamError !== null || FAILED_FINISH_REASONS.has(finishReason ?? '');
    if (failureNotified || !failed) return;
    failureNotified = true;
    options.onFailed?.();
  };

  const snapshot = (): SseTapResult => ({
    completed: streamCompleted,
    content: replyChunks.join(''),
    deltaCount: replyChunks.length,
    generationId,
    finishReason,
    nativeFinishReason,
    usage,
    responseMetadata,
    streamError,
  });

  const consumeDataLine = async (line: string): Promise<void> => {
    const json = parseSseJson(line);
    if (!json) return;
    const firstId =
      !generationId && typeof json.id === 'string' && json.id.length > 0 ? json.id : null;
    if (firstId) generationId = firstId;
    usage = asRecord(json.usage) ?? usage;
    responseMetadata = { ...responseMetadata, ...boundedResponseMetadata(json) };
    const choice = Array.isArray(json.choices) ? asRecord(json.choices[0]) : null;
    streamError ??= readStreamError(json.error ?? choice?.error);
    const deltaFields = asRecord(choice?.delta);
    const delta = deltaFields?.content;
    const reasoning = readExposedReasoning(deltaFields);
    if (reasoning) {
      structuredReasoningSeen = true;
      pendingOutput.push({ kind: 'reasoning', text: reasoning });
    }
    if (typeof delta === 'string') {
      if (delta.length === 0) replyChunks.push('');
      else splitter.push(delta, !structuredReasoningSeen);
    }
    if (typeof choice?.finish_reason === 'string') finishReason = choice.finish_reason;
    if (typeof choice?.native_finish_reason === 'string')
      nativeFinishReason = choice.native_finish_reason.slice(0, 64);
    // Snapshot received text before I/O, so cleanup retains it even if identity storage fails.
    // A database failure is not malformed SSE: propagate it through pipeline cleanup.
    if (firstId) await options.onGenerationId?.(firstId);
    forwardPending();
  };

  const tap = new Transform({
    transform(chunk, _encoding, callback) {
      // A network chunk can end halfway through a Chinese character or emoji.
      sseBuffer += decoder.write(chunk);
      const lines = sseBuffer.split('\n');
      // 保留最后一行（可能不完整），其余行处理
      sseBuffer = lines.pop() || '';

      void (async () => {
        for (const line of lines) {
          if (tap.destroyed || streamCompleted) break;
          if (line.startsWith('data:') && line.slice(5).trim() === '[DONE]') {
            splitter.finish();
            forwardPending();
            streamCompleted = true;
          } else if (line.startsWith('data:')) {
            await consumeDataLine(line);
          }
        }
      })().then(
        () => {
          callback(null, chunk);
          notifyFailed();
        },
        (err: Error) => callback(err)
      );
    },
    flush(callback) {
      void (async () => {
        sseBuffer += decoder.end();
        if (!streamCompleted && sseBuffer.startsWith('data:')) {
          if (sseBuffer.slice(5).trim() === '[DONE]') streamCompleted = true;
          else await consumeDataLine(sseBuffer);
        }
        splitter.finish();
        forwardPending();
        await options.onEnd(snapshot());
      })().then(
        () => callback(),
        (err: Error) => callback(err)
      );
    },
  });

  return Object.assign(tap, { snapshot });
}

/** `data:` 行的 JSON 对象；不是 JSON 对象（含畸形行）时返回 null，调用方跳过该行。 */
function parseSseJson(line: string): Record<string, unknown> | null {
  try {
    return asRecord(JSON.parse(line.slice(5).trimStart()));
  } catch {
    return null;
  }
}

function readStreamError(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const code = asRecord(value)?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code).slice(0, 64) : 'error';
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Prefer one readable representation; encrypted blocks and signatures are never exposed. */
export function readExposedReasoning(delta: Record<string, unknown> | null): string {
  if (!delta) return '';
  for (const field of ['reasoning_content', 'reasoning']) {
    if (isReadableReasoningText(delta[field])) return delta[field];
  }
  if (!Array.isArray(delta.reasoning_details)) return '';
  return delta.reasoning_details
    .flatMap((detail: unknown) => {
      const value = asRecord(detail);
      if (value?.type === 'reasoning.text' && isReadableReasoningText(value.text))
        return [value.text];
      if (value?.type === 'reasoning.summary' && isReadableReasoningText(value.summary))
        return [value.summary];
      return [];
    })
    .join('');
}

function isReadableReasoningText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.trim().replace(/\s+/g, ' ').toLowerCase() !== '[some reasoning content is encrypted]'
  );
}

/** Only a leading provider protocol region is special; later roleplay <think> text stays literal. */
export function createLeadingThinkingSplitter(callbacks: {
  onContent: (text: string) => void;
  onReasoning: (text: string) => void;
}) {
  let phase: 'prefix' | 'reasoning' | 'content' = 'prefix';
  let pending = '';
  const opening = '<think>';
  const closing = '</think>';
  const read = (text: string, exposeReasoning: boolean): void => {
    if (phase === 'content') {
      if (text) callbacks.onContent(text);
      return;
    }
    pending += text;
    if (phase === 'prefix') {
      const candidate = pending.trimStart().toLowerCase();
      if (candidate.startsWith(opening)) {
        pending = pending.trimStart().slice(opening.length);
        phase = 'reasoning';
      } else if (opening.startsWith(candidate) && pending.length <= 256) return;
      else {
        phase = 'content';
        callbacks.onContent(pending);
        pending = '';
        return;
      }
    }
    const end = pending.toLowerCase().indexOf(closing);
    if (end >= 0) {
      if (exposeReasoning && end > 0) callbacks.onReasoning(pending.slice(0, end));
      const answer = pending.slice(end + closing.length);
      pending = '';
      phase = 'content';
      if (answer) callbacks.onContent(answer);
      return;
    }
    let suffix = Math.min(pending.length, closing.length - 1);
    while (suffix > 0 && !closing.startsWith(pending.slice(-suffix).toLowerCase())) suffix -= 1;
    const ready = pending.slice(0, pending.length - suffix);
    pending = suffix > 0 ? pending.slice(-suffix) : '';
    if (exposeReasoning && ready) callbacks.onReasoning(ready);
  };
  return {
    push: (text: string, exposeReasoning = true) => read(text, exposeReasoning),
    finish: () => {
      if (phase === 'prefix' && pending) callbacks.onContent(pending);
      else if (phase === 'reasoning' && pending) callbacks.onReasoning(pending);
      pending = '';
    },
  };
}

function boundedResponseMetadata(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const safeKeys = ['id', 'object', 'created', 'model', 'usage', 'venice_parameters'];
  return Object.fromEntries(safeKeys.flatMap((key) => (key in source ? [[key, source[key]]] : [])));
}
