/**
 * apipaths 首发的影子续跑（用户 12-07 拍板）：首发输给首字兜底后不取消，在后台读完，
 * 用和交付那一路相同的规则（卡顿 stall_ms、拒答词池前 check_chars 个字、上游报错、字数上限）判它自己的结局。
 *
 * 只为攒样本：不写正文、不交付、不扣星尘，也不改 st_chat_turns 的 primary_outcome（首发在输掉那一刻已按 race_lost 记过）。
 * 结果只进指标 st_chat_shadow_primaries / st_chat_shadow_first_token 与 pino chat.shadow_primary.completed。
 * 影子调用本身的用量照常由 forwardRelayCall 记进 ops.llm_calls 同一行。
 */
import type { LlmKeySlot } from '@miniapp/shared';
import { boundedLabel } from '../../lib/engineering-telemetry-exporter.js';
import { countEngineering, durationEngineering } from '../../lib/engineering-observability.js';
import type { StreamEnd } from './costs/call-ledger.js';
import { readChatRecoveryConfig } from './chat-recovery-config.js';
import { GenerationAbortReason } from './failure-diagnostics.js';
import { ShadowCapReached, type ShadowHooks } from './first-token-fallback.js';
import { visibleCharLimit } from './generation-stream.js';
import { runStreamPass } from './stream-pass.js';
import { involvesMinor, recentDialogue } from './stream-recovery.js';
import type { GenerationLogger, GenerationRequest } from './types.js';

/**
 * 12-09 用户定停掉：分组对比的样本已够，续跑的首发照常扣费（占 apipaths 首发扣费 41%–77%）。
 * 关掉后输掉的首发在出字前就取消，apipaths 不收费。要再攒样本时改回 true。
 */
export const SHADOW_PRIMARY_ENABLED: boolean = false;

/** 从首发派发起算，影子最多跑 60 秒 */
export const SHADOW_CAP_MS = 60_000;

/**
 * refused_minor：拒答 / 内容过滤的文本涉及未成年人，分析失败原因时按用户口径排除。
 * 2026-12-29 起只影响指标口径，不再代表「没重写」（交付那一路一律重写）。
 */
export type ShadowOutcome =
  | 'success'
  | 'interrupted'
  | 'refused'
  | 'refused_minor'
  | 'error'
  | 'timeout'
  | 'cancelled';

const INTERRUPTED: ReadonlySet<StreamEnd> = new Set<StreamEnd>([
  'stalled',
  'stream_error',
  'disconnected',
  'provider_error',
  'length',
  'output_cap',
]);

interface ShadowContext {
  request: GenerationRequest;
  lane: 'chat' | 'free_zone';
  log: GenerationLogger;
}

interface ShadowRecord {
  outcome: ShadowOutcome;
  /** 出字后是流结束方式；没出字是 ShadowNoOutputReason */
  end: string;
  firstTokenMs: number | null;
  durationMs: number;
  chars: number;
  refusalHit: boolean;
}

export function createShadowHooks(context: ShadowContext): ShadowHooks {
  return {
    capMs: SHADOW_CAP_MS,
    stopsShadow: (reason) => reason instanceof GenerationAbortReason && reason.code === 'USER_STOP',
    onFirstToken: (response, info) => {
      void readShadow(context, response, info)
        .then((record) => report(context, record))
        .catch((err: unknown) =>
          context.log.sys.warn(
            {
              err,
              event: 'chat.shadow_primary.failed',
              historyId: context.request.historyId ?? null,
              model: context.request.model.providerModelId,
            },
            '首发影子续跑读流失败'
          )
        )
        .finally(info.done);
    },
    onNoOutput: ({ reason, observedMs }) =>
      report(context, {
        outcome: reason === 'timeout' ? 'timeout' : reason === 'cancelled' ? 'cancelled' : 'error',
        end: reason,
        firstTokenMs: null,
        durationMs: observedMs,
        chars: 0,
        refusalHit: false,
      }),
  };
}

async function readShadow(
  context: ShadowContext,
  response: Response,
  info: { firstTokenMs: number; signal: AbortSignal }
): Promise<ShadowRecord> {
  const started = performance.now();
  // 拒答词池与 st_chat_turns 同口径：开关关着也判；卡顿阈值同交付那一路
  const config = await readChatRecoveryConfig();
  const outputCap = new AbortController();
  const limit = visibleCharLimit(context.request);
  let chars = 0;
  let head = '';
  const pass = await runStreamPass({
    body: response.body ?? new ReadableStream<Uint8Array>(),
    signal: info.signal,
    outputCap: outputCap.signal,
    generationId: null,
    onContent: (text) => {
      chars += text.length;
      if (head.length < 200) head += text;
      if (chars > limit && !outputCap.signal.aborted) outputCap.abort();
    },
    stallMs: config?.interruption.stall_ms ?? null,
    refusal: config?.refusal.keywords.length
      ? { checkChars: config.refusal.check_chars, keywords: config.refusal.keywords }
      : null,
  });
  return {
    outcome: outcomeOf(pass.end, info.signal, () =>
      involvesMinor([head, ...recentDialogue(context.request)])
    ),
    end: pass.end,
    firstTokenMs: info.firstTokenMs,
    durationMs: info.firstTokenMs + (performance.now() - started),
    chars,
    refusalHit: pass.refusalHit,
  };
}

function outcomeOf(end: StreamEnd, signal: AbortSignal, minor: () => boolean): ShadowOutcome {
  if (end === 'cancelled')
    return signal.reason instanceof ShadowCapReached ? 'timeout' : 'cancelled';
  if (end === 'refused' || end === 'content_filter') return minor() ? 'refused_minor' : 'refused';
  if (INTERRUPTED.has(end)) return 'interrupted';
  return 'success';
}

function report(context: ShadowContext, record: ShadowRecord): void {
  const { model } = context.request;
  const keySlot: LlmKeySlot = model.keySlot ?? 'default';
  const attrs = {
    platform: model.provider,
    model: boundedLabel('model', model.providerModelId, 64),
    lane: context.lane,
    key_slot: keySlot,
    outcome: record.outcome,
    end: record.end,
  };
  countEngineering('st_chat_shadow_primaries', attrs);
  if (record.firstTokenMs !== null)
    durationEngineering('st_chat_shadow_first_token', record.firstTokenMs, {
      platform: attrs.platform,
      model: attrs.model,
      lane: attrs.lane,
      key_slot: keySlot,
    });
  context.log.biz.info(
    {
      event: 'chat.shadow_primary.completed',
      historyId: context.request.historyId ?? null,
      provider: model.provider,
      model: model.providerModelId,
      keySlot,
      lane: context.lane,
      outcome: record.outcome,
      end: record.end,
      firstTokenMs: record.firstTokenMs === null ? null : Math.round(record.firstTokenMs),
      durationMs: Math.round(record.durationMs),
      chars: record.chars,
      refusalHit: record.refusalHit,
    },
    '首发影子续跑结束'
  );
}
