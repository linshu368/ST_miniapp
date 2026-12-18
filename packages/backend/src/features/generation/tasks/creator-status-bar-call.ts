/**
 * 状态栏格式 AI 的单次模型调用：选模型、发请求、读出 JSON、记下结局。重试与合格判定在 creator-status-bar.ts。
 *
 * 模型：最后一次是兜底，之前都是首发。建卡页首发只试 1 次、失败直接换兜底（首发被内容过滤时重试几乎必然再被拦），
 * 与开场白 / 背景润色同一对模型（POLISH_MODELS），关思考；玩家工具箱首发试 2 次再换兜底，仍是 DeepSeek 官方
 * deepseek-v4-pro（复用 DEEPSEEK_* 配置，关思考）＋ OpenRouter deepseek-v4.1-flash。
 * 运营批量可指定模型，全程走 OpenRouter，最多 3 次。
 */
import type { LlmModelProvider } from '@miniapp/shared';
import { config } from '../../../platform/config.js';
import { clientFetch } from '../../../platform/observability/fetch.js';
import { forwardToUpstream, resolveProviderUpstream } from '../upstream.js';
import { POLISH_MODELS } from './creator-polish-prompts.js';
import { attemptFailure } from './creator-status-bar-outcome.js';
import type { StatusBarAiContext } from './creator-status-bar-prompts.js';

/** 玩家工具箱、运营批量每个请求最多调几次模型。 */
const MAX_ATTEMPTS = 3;
/** 建卡页：首发、兜底各一次。 */
const CREATOR_MAX_ATTEMPTS = 2;

/** 玩家工具箱的主模型：DeepSeek 官方 v4 pro（关思考）。 */
export const STATUS_BAR_AI_MODEL = 'deepseek-v4-pro';
/** 玩家工具箱的兜底（最后一次尝试、或没配 DeepSeek 密钥时）：OpenRouter 上的 v4.1 flash。 */
export const STATUS_BAR_AI_FALLBACK_MODEL = 'deepseek/deepseek-v4.1-flash-1017';

/** 每次调用的时限：v4 pro 写一整栏比 flash 慢，留足。 */
const TIMEOUT_MS = 120_000;
const MAX_RESPONSE_BYTES = 262_144;
const TEMPERATURE = 0.7;

const deepseekFetch = clientFetch('status_bar.template_ai', 'deepseek');

/** deepseek = DeepSeek 官方接口；其余是 generation 的上游平台 */
type AiRoute = { channel: 'deepseek' | LlmModelProvider; model: string; thinkingOff?: true };

/** 这个请求最多调几次模型，都不合格或都失败才报错。 */
export function maxAttempts({ audience, model }: Pick<AttemptRun, 'audience' | 'model'>): number {
  return audience === 'player' || model ? MAX_ATTEMPTS : CREATOR_MAX_ATTEMPTS;
}

/** 第几次尝试走哪个模型；指定了模型（运营批量）就全程按指定的走 OpenRouter。 */
export function routeForAttempt(
  attempt: number,
  audience: StatusBarAiContext['audience'] = 'creator',
  override?: string
): AiRoute {
  if (override) return { channel: 'openrouter', model: override };
  const last = attempt >= maxAttempts({ audience }) - 1;
  if (audience === 'creator') {
    const { provider, model } = last ? POLISH_MODELS.fallback : POLISH_MODELS.primary;
    return { channel: provider, model, thinkingOff: true };
  }
  if (!last && config.deepseek.apiKey) return { channel: 'deepseek', model: STATUS_BAR_AI_MODEL };
  return { channel: 'openrouter', model: STATUS_BAR_AI_FALLBACK_MODEL };
}

export class CreatorStatusBarError extends Error {
  constructor(
    readonly code: 'unavailable' | 'invalid_output',
    message: string,
    /** 失败原因的固定枚举，给监控归类；unavailable 的 message 本身就是 */
    readonly reason: string = message
  ) {
    super(message);
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function readBody(response: Response, signal: AbortSignal): Promise<string> {
  if (!response.body) throw new CreatorStatusBarError('unavailable', 'empty_response');
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_RESPONSE_BYTES)
        throw new CreatorStatusBarError('unavailable', 'response_too_large');
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

function send(
  route: AiRoute,
  systemPrompt: string,
  user: string,
  signal: AbortSignal
): Promise<Response> {
  const messages = [
    { role: 'system', content: systemPrompt },
    { role: 'user', content: user },
  ];
  if (route.channel === 'deepseek') {
    const deepseek = config.deepseek;
    return deepseekFetch(deepseek.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${deepseek.apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: route.model,
        stream: false,
        temperature: TEMPERATURE,
        max_tokens: 8_192,
        response_format: { type: 'json_object' },
        thinking: { type: 'disabled' },
        messages,
      }),
      signal,
    });
  }
  const upstream = resolveProviderUpstream(route.channel, route.model);
  if (!upstream.apiKey) throw new CreatorStatusBarError('unavailable', 'unconfigured');
  return forwardToUpstream({
    ...upstream,
    method: 'POST',
    signal,
    body: JSON.stringify({
      model: route.model,
      stream: false,
      temperature: TEMPERATURE,
      max_tokens: 12_000,
      response_format: { type: 'json_object' },
      ...(route.thinkingOff ? { reasoning: { enabled: false, exclude: true } } : {}),
      messages,
    }),
  });
}

/** 调一次模型，返回解析后的 JSON 对象（容忍模型包了代码围栏）。 */
async function callJson(
  systemPrompt: string,
  user: string,
  signal: AbortSignal,
  route: AiRoute
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await send(route, systemPrompt, user, signal);
  } catch (error) {
    if (error instanceof CreatorStatusBarError) throw error;
    throw new CreatorStatusBarError('unavailable', signal.aborted ? 'timeout' : 'transport');
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new CreatorStatusBarError('unavailable', 'http_' + response.status);
  }
  let payload: unknown;
  try {
    payload = JSON.parse(await readBody(response, signal));
  } catch (error) {
    if (error instanceof CreatorStatusBarError) throw error;
    // 响应头先到、正文读到一半撞上时限的也在这里
    throw new CreatorStatusBarError('unavailable', signal.aborted ? 'timeout' : 'invalid_response');
  }
  const choice: unknown =
    isRecord(payload) && Array.isArray(payload.choices) ? payload.choices[0] : null;
  const content = isRecord(choice) && isRecord(choice.message) ? choice.message.content : null;
  const finish = isRecord(choice) ? choice.finish_reason : null;
  if (typeof content !== 'string' || finish !== 'stop')
    // 带上 finish_reason（length = 写到上限被截断，content_filter = 被模型拦截），方便定位。
    throw new CreatorStatusBarError(
      'invalid_output',
      `模型没有给出完整结果（${typeof finish === 'string' ? finish : '无内容'}）`,
      finish === 'length' || finish === 'content_filter'
        ? finish
        : typeof content === 'string'
          ? 'provider_error'
          : 'empty'
    );
  const parsed = parseModelJson(content);
  if (!parsed)
    throw new CreatorStatusBarError('invalid_output', '模型输出的不是合法 JSON', 'not_json');
  return parsed;
}

/**
 * 容忍模型常见的小毛病：代码围栏、JSON 前后多一句话、字符串里直接换行（清单、列表的开局值常见）。
 * 只做确定性的修补，修不好就返回 null。
 */
function parseModelJson(content: string): Record<string, unknown> | null {
  const start = content.indexOf('{');
  const end = content.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  const body = content.slice(start, end + 1);
  for (const candidate of [body, escapeControlCharsInStrings(body)]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (isRecord(parsed)) return parsed;
    } catch {
      // 试下一种修补
    }
  }
  return null;
}

function escapeControlCharsInStrings(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const ch of text) {
    if (inString && !escaped && ch === '\n') out += '\\n';
    else if (inString && !escaped && ch === '\r') out += '';
    else if (inString && !escaped && ch === '\t') out += '\\t';
    else out += ch;
    if (escaped) escaped = false;
    else if (ch === '\\') escaped = inString;
    else if (ch === '"') inString = !inString;
  }
  return out;
}

/** 每次调用模型单独计时；作者那边断开（关页面）则整体停止。 */
function attemptSignal(callerSignal: AbortSignal | undefined, timeoutMs = TIMEOUT_MS) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
}

export interface AttemptRun extends Pick<StatusBarAiContext, 'audience' | 'trace'> {
  systemPrompt: string;
  callerSignal?: AbortSignal;
  model?: string;
  timeoutMs?: number;
  /** 整栏只剩说明没写好时的补写那一次，监控和日志单独归一类 */
  role?: 'repair';
}

/** 第 attempt 次调模型，单独计时，并把结局记进 trace；作者已离开的不记 */
export async function runAttempt(
  run: AttemptRun,
  attempt: number,
  prompt: string
): Promise<Record<string, unknown>> {
  const route = routeForAttempt(attempt, run.audience, run.model);
  const started = performance.now();
  const note = (verdict: ReturnType<typeof attemptFailure>) =>
    run.trace?.push({
      ...(run.role ? { role: run.role } : {}),
      platform: route.channel,
      model: route.model,
      ...verdict,
      durationMs: Math.round(performance.now() - started),
    });
  try {
    const raw = await callJson(
      run.systemPrompt,
      prompt,
      attemptSignal(run.callerSignal, run.timeoutMs),
      route
    );
    note({ outcome: 'success', reason: 'none' });
    return raw;
  } catch (error) {
    if (!run.callerSignal?.aborted)
      note(attemptFailure(error instanceof CreatorStatusBarError ? error.reason : 'unexpected'));
    throw error;
  }
}
