/**
 * 角色卡润色的首发 / 兜底竞速（用户 12-08 定）。规则参照畅聊，但单独实现：畅聊的
 * forwardWithFirstTokenFallback 绑着轮次记录、台账和畅聊首字指标，润色不是聊天轮次，套用会混进畅聊看板。
 *
 * - 「出字」= 正文攒够拒答检查的字数且没命中词池（或流正常结束）。攒字期间不推给前端，拒答不会被用户看到。
 * - 首发 8 秒内没出字就启动兜底，首发不取消、两路谁先出字用谁；首发出字前报错、被拒单、拒答，立刻兜底。
 *   关不掉思考的首发（thinkingHoldsFallback）例外：8 秒内开始思考就先不起兜底，正文最迟等到 23 秒。
 * - splitRefusals（只有背景润色开）：命中拒答词池后兜底照样立刻启动，被拒的那一路在后台再读一小段原话，
 *   只用来给拒答分类（creator-polish-refusal.ts），不展示、不影响谁交付。
 * - 首发出字后卡顿、报错、断开：通知前端清空，兜底从头重写。兜底自己出问题不再兜底，按未完成处理。
 */
import { createRefusalDetector, runStreamPass, type RefusalRule } from '../stream-pass.js';
import type { StreamEnd } from '../costs/call-ledger.js';
import {
  REFUSAL_TAIL_MS,
  REFUSAL_TEXT_CHARS,
  refusalExcerpt,
  refusalMentionsMinor,
} from './creator-polish-refusal.js';

/**
 * 首发多久没出正文就启动兜底。12-10 首发换 Surplus glm-5.3 时从 23 秒收到 8 秒（当时出字 P90 约 6.2 秒）；
 * 12-15 首发换 OpenRouter Grok 4.20（关思考），本机真实提示词 24 次出字 P50 1.3–2.0 秒、最慢 2.8 秒，时限没动。
 * 思考不算出字：它只单独展示给用户看（见 onThinking），不撤时限；thinkingHoldsFallback 的首发除外。
 */
export const POLISH_PRIMARY_FIRST_TOKEN_MS = 8_000;
/** 兜底从启动起多久没出字就放弃；首发的出字总时限 = 8 + 15 秒 */
export const POLISH_FALLBACK_FIRST_TOKEN_MS = 15_000;
export const POLISH_STALL_MS = 5_000;
/** 防止上游异常时无限写：远大于背景润色的正常篇幅 */
const POLISH_OUTPUT_CAP_CHARS = 100_000;

/** 出字后遇到这些结局，首发那一路由兜底擦掉重写（与畅聊 stream-recovery 同口径） */
const REWRITE_ENDS: ReadonlySet<StreamEnd> = new Set([
  'stalled',
  'stream_error',
  'content_filter',
  'provider_error',
  'disconnected',
]);

export type PolishRole = 'primary' | 'fallback';
export type PolishFallbackTrigger = 'first_token_timeout' | 'primary_failed' | 'interrupted';
export type PolishAttemptEnd = StreamEnd | 'http_error' | 'transport_error' | 'race_lost';

export interface PolishLeg {
  role: PolishRole;
  model: string;
  /**
   * 首发关不掉思考时为 true：8 秒内收到思考就撤掉「启动兜底」的计时，正文改由出字总时限（8 + 15 秒）管。
   * hydrogen 12-21 用真实背景提示词实测 24 次：思考首包最慢 7.1 秒，正文首字 P50 10 秒、最慢 15.1 秒，
   * 只看正文的话约七成会被兜底抢走。
   */
  thinkingHoldsFallback?: boolean;
  open(signal: AbortSignal): Promise<Response>;
}

export interface PolishAttemptReport {
  role: PolishRole;
  model: string;
  httpStatus: number | null;
  /** 从这一路派发到出字（过了拒答检查）的毫秒数；没出字为 null */
  firstTokenMs: number | null;
  /** 从这一路派发到第一包思考的毫秒数；没有思考为 null */
  firstThinkingMs: number | null;
  /** 这一路收到的思考字数（包括正文开始后没有转发的） */
  thinkingChars: number;
  end: PolishAttemptEnd | null;
  refused: boolean;
  /** 拒答时命中的词池关键词，和已收到的正文开头（没开 splitRefusals 时命中即掐断，往往很短）；只进日志，用来抽查 */
  refusalKeyword: string | null;
  refusalOpening: string | null;
  /** 拒答原话提到未成年；只在开了 splitRefusals 时判，否则恒为 false */
  refusedMinor: boolean;
  maxGapMs: number | null;
  /** OpenRouter generation id（流里第一包就有）：按它查这一路的实际花费，落败、被取消的也扣钱；没收到流为 null */
  generationId: string | null;
  /** 这一路发出的时刻（毫秒时间戳），记调用台账用 */
  dispatchedAt: number;
}

export interface PolishRaceResult {
  /** 最终交付那一路正常写完且有内容 */
  completed: boolean;
  /** 用户最终看到的字数（清空重写后只算重写的） */
  characters: number;
  winner: PolishRole | null;
  trigger: PolishFallbackTrigger | null;
  /** 没有任何一路出字时，最后一个 HTTP 错误码（给报错文案用） */
  lastHttpStatus: number | null;
  attempts: PolishAttemptReport[];
}

interface Attempt {
  leg: PolishLeg;
  report: PolishAttemptReport;
  abort: AbortController;
  /** 出字时限：出字后撤掉 */
  deadline: AbortController;
  deadlineTimer?: ReturnType<typeof setTimeout>;
  /** 拒答后继续读原话的时限 */
  tailTimer?: ReturnType<typeof setTimeout>;
  startedAt: number;
  detector: ReturnType<typeof createRefusalDetector> | null;
  buffer: string;
  claimed: boolean;
  /** 读流结束（含 HTTP 失败）；结局写进 report.end */
  done: Promise<StreamEnd | null>;
}

interface RaceContext {
  refusal: RefusalRule | null;
  splitRefusals: boolean;
  signal: AbortSignal;
  deliver(text: string): void;
  /** 某一路收到思考：记到这一路的报告里，正文开始前转发给前端 */
  onThinking(attempt: Attempt, text: string): void;
  /** 某一路过了拒答检查、可以交付 */
  onClaim(attempt: Attempt): boolean;
  /** 某一路已判拒答、但还在后台读原话：不等它读完就往下走 */
  onRefused?(attempt: Attempt): void;
}

function startAttempt(leg: PolishLeg, firstTokenMs: number, ctx: RaceContext): Attempt {
  const abort = new AbortController();
  const deadline = new AbortController();
  const attempt: Attempt = {
    leg,
    report: {
      role: leg.role,
      model: leg.model,
      httpStatus: null,
      firstTokenMs: null,
      firstThinkingMs: null,
      thinkingChars: 0,
      end: null,
      refused: false,
      refusalKeyword: null,
      refusalOpening: null,
      refusedMinor: false,
      maxGapMs: null,
      generationId: null,
      dispatchedAt: Date.now(),
    },
    abort,
    deadline,
    deadlineTimer: setTimeout(() => deadline.abort(), firstTokenMs),
    startedAt: performance.now(),
    detector: ctx.refusal?.keywords.length ? createRefusalDetector(ctx.refusal) : null,
    buffer: '',
    claimed: false,
    done: Promise.resolve(null),
  };
  attempt.done = readAttempt(attempt, ctx).finally(() => {
    clearTimeout(attempt.deadlineTimer);
    clearTimeout(attempt.tailTimer);
  });
  return attempt;
}

function claim(attempt: Attempt, ctx: RaceContext): void {
  if (!ctx.onClaim(attempt)) return;
  attempt.claimed = true;
  attempt.report.firstTokenMs = Math.round(performance.now() - attempt.startedAt);
  ctx.deliver(attempt.buffer);
  attempt.buffer = '';
}

function markRefused(attempt: Attempt, ctx: RaceContext): void {
  const seen = attempt.buffer.toLowerCase();
  attempt.report.refused = true;
  attempt.report.refusalKeyword =
    ctx.refusal?.keywords.find((word) => word && seen.includes(word.toLowerCase())) ?? null;
  recordRefusalText(attempt, ctx);
}

function recordRefusalText(attempt: Attempt, ctx: RaceContext): void {
  attempt.report.refusalOpening = refusalExcerpt(attempt.buffer);
  if (ctx.splitRefusals) attempt.report.refusedMinor = refusalMentionsMinor(attempt.buffer);
}

/** 流里命中词池：要分类就留着这一路读原话（结局先记下，兜底立刻启动），否则当场掐断。 */
function refuseMidStream(attempt: Attempt, ctx: RaceContext): void {
  markRefused(attempt, ctx);
  if (!ctx.splitRefusals || attempt.buffer.length >= REFUSAL_TEXT_CHARS) {
    attempt.abort.abort();
    return;
  }
  attempt.report.end ??= 'refused';
  attempt.tailTimer = setTimeout(() => attempt.abort.abort(), REFUSAL_TAIL_MS);
  ctx.onRefused?.(attempt);
}

function onAttemptContent(attempt: Attempt, text: string, ctx: RaceContext) {
  if (attempt.abort.signal.aborted) return;
  if (attempt.report.refused) {
    attempt.buffer += text;
    recordRefusalText(attempt, ctx);
    if (attempt.buffer.length >= REFUSAL_TEXT_CHARS) attempt.abort.abort();
    return;
  }
  if (attempt.claimed) {
    ctx.deliver(text);
    return;
  }
  attempt.buffer += text;
  const state = attempt.detector ? attempt.detector.push(text) : text.trim() ? 'clear' : 'checking';
  if (state === 'refused') refuseMidStream(attempt, ctx);
  else if (state === 'clear') claim(attempt, ctx);
}

async function readAttempt(attempt: Attempt, ctx: RaceContext): Promise<StreamEnd | null> {
  const signal = AbortSignal.any([ctx.signal, attempt.abort.signal]);
  let response: Response;
  try {
    response = await attempt.leg.open(AbortSignal.any([signal, attempt.deadline.signal]));
  } catch {
    // 落败被取消时 report.end 已是 race_lost，不覆盖
    attempt.report.end ??= ctx.signal.aborted
      ? 'cancelled'
      : attempt.deadline.signal.aborted
        ? 'stalled'
        : 'transport_error';
    return null;
  }
  attempt.report.httpStatus = response.status;
  if (!response.ok || !response.body) {
    await response.body?.cancel().catch(() => undefined);
    attempt.report.end ??= 'http_error';
    return null;
  }
  const cap = new AbortController();
  let received = 0;
  const pass = await runStreamPass({
    body: response.body,
    signal,
    outputCap: cap.signal,
    generationId: null,
    onContent: (text) => {
      received += text.length;
      if (received > POLISH_OUTPUT_CAP_CHARS) cap.abort();
      onAttemptContent(attempt, text, ctx);
    },
    onReasoning: (text) => ctx.onThinking(attempt, text),
    reasoningCountsAsOutput: false,
    stallMs: POLISH_STALL_MS,
    // 拒答由本文件自己判（要在交付前判），这里不再判
    refusal: null,
    firstToken: {
      signal: attempt.deadline.signal,
      onFirstOutput: () => clearTimeout(attempt.deadlineTimer),
    },
    truncated: response.headers.get('x-si-truncated') === '1',
  });
  attempt.report.maxGapMs = pass.maxGapMs;
  attempt.report.generationId = pass.result.generationId;
  if (!attempt.claimed && !attempt.report.refused && attempt.detector?.settle() === 'refused')
    markRefused(attempt, ctx);
  // 流正常结束时还没攒够检查字数：短内容也算出字
  if (
    !attempt.claimed &&
    !attempt.report.refused &&
    attempt.buffer.trim() &&
    (pass.end === 'completed' || pass.end === 'length')
  )
    claim(attempt, ctx);
  attempt.report.end ??= attempt.report.refused ? 'refused' : pass.end;
  return pass.end;
}

/** 首发与兜底竞速到有一路出字（或全部失败）。返回出字那一路。 */
async function raceFirstToken(
  input: { primary: PolishLeg; fallback: PolishLeg },
  ctx: Omit<RaceContext, 'onClaim' | 'onRefused'>,
  state: { trigger: PolishFallbackTrigger | null; attempts: Attempt[] }
): Promise<Attempt | null> {
  let winner: Attempt | null = null;
  let fallback: Attempt | null = null;
  let resolveWinner!: (value: Attempt | null) => void;
  const decided = new Promise<Attempt | null>((resolve) => (resolveWinner = resolve));
  const threshold = setTimeout(
    () => startFallback('first_token_timeout'),
    POLISH_PRIMARY_FIRST_TOKEN_MS
  );
  const race: RaceContext = {
    ...ctx,
    onThinking: (attempt, text) => {
      if (attempt.leg.thinkingHoldsFallback && text.trim()) clearTimeout(threshold);
      ctx.onThinking(attempt, text);
    },
    onClaim: (attempt) => {
      if (winner) return false;
      winner = attempt;
      for (const other of state.attempts)
        if (other !== attempt && !other.report.end) {
          other.report.end = 'race_lost';
          other.abort.abort();
        }
      resolveWinner(attempt);
      return true;
    },
    onRefused: () => settleIfAllFailed(),
  };
  const startFallback = (trigger: PolishFallbackTrigger) => {
    if (fallback || winner || ctx.signal.aborted) return;
    state.trigger = trigger;
    fallback = startAttempt(input.fallback, POLISH_FALLBACK_FIRST_TOKEN_MS, race);
    state.attempts.push(fallback);
    void fallback.done.then(settleIfAllFailed);
  };
  const settleIfAllFailed = () => {
    if (winner) return;
    if (!fallback) startFallback('primary_failed');
    // 用户已停止时不会再起兜底，这里直接收尾
    if (state.attempts.every((item) => item.report.end)) resolveWinner(null);
  };
  const primary = startAttempt(
    input.primary,
    POLISH_PRIMARY_FIRST_TOKEN_MS + POLISH_FALLBACK_FIRST_TOKEN_MS,
    race
  );
  state.attempts.push(primary);
  void primary.done.then(settleIfAllFailed);
  try {
    return await decided;
  } finally {
    clearTimeout(threshold);
  }
}

export async function runPolishRace(input: {
  primary: PolishLeg;
  fallback: PolishLeg;
  refusal: RefusalRule | null;
  /** 拒答后多读一段原话，把「未成年拒答」单独分出来；不传 = 命中即掐断、不分类 */
  splitRefusals?: boolean;
  signal: AbortSignal;
  onDelta(text: string): void;
  onReset(): void;
  /** 传了才把思考转发给前端；不传也照样在报告里记思考到达时间和字数 */
  onThinking?: (text: string) => void;
}): Promise<PolishRaceResult> {
  let characters = 0;
  /** 正文开始后不再转发思考（前端此时已收起思考条），重写时也不再转发 */
  let contentStarted = false;
  const ctx = {
    refusal: input.refusal,
    splitRefusals: input.splitRefusals ?? false,
    signal: input.signal,
    deliver: (text: string) => {
      if (!text) return;
      contentStarted = true;
      characters += text.length;
      input.onDelta(text);
    },
    onThinking: (attempt: Attempt, text: string) => {
      if (!text || attempt.report.refused) return;
      attempt.report.firstThinkingMs ??= Math.round(performance.now() - attempt.startedAt);
      attempt.report.thinkingChars += text.length;
      if (!contentStarted && !attempt.abort.signal.aborted && !input.signal.aborted)
        input.onThinking?.(text);
    },
  };
  const state: { trigger: PolishFallbackTrigger | null; attempts: Attempt[] } = {
    trigger: null,
    attempts: [],
  };
  const result = (winner: Attempt | null, end: StreamEnd | null): PolishRaceResult => ({
    completed: end === 'completed' && characters > 0,
    characters,
    winner: winner?.leg.role ?? null,
    trigger: state.trigger,
    lastHttpStatus:
      [...state.attempts].reverse().find((item) => item.report.end === 'http_error')?.report
        .httpStatus ?? null,
    attempts: state.attempts.map((item) => item.report),
  });

  let winner = await raceFirstToken(input, ctx, state);
  if (!winner) {
    await Promise.all(state.attempts.map((item) => item.done));
    return result(null, null);
  }
  let end = await winner.done;
  if (winner.leg.role === 'primary' && end && REWRITE_ENDS.has(end) && !input.signal.aborted) {
    // 首发写到一半出问题：前端清空，兜底从头重写（这一路自己不再兜底）
    state.trigger = 'interrupted';
    characters = 0;
    input.onReset();
    const rewrite = startAttempt(input.fallback, POLISH_FALLBACK_FIRST_TOKEN_MS, {
      ...ctx,
      onClaim: () => true,
    });
    state.attempts.push(rewrite);
    end = await rewrite.done;
    winner = rewrite.claimed ? rewrite : null;
    if (!winner) return result(null, null);
  }
  await Promise.all(state.attempts.map((item) => item.done));
  return result(winner, end);
}

export type PolishAttemptSlot = 'primary' | 'fallback' | 'rewrite';
type PolishLogValue = string | number | boolean | null;

/**
 * 每一路是首发、竞速兜底还是出字后重写（日志和调用台账共用）。
 * 出字后重写的那一路总是最后加进来的，且只在 trigger=interrupted 时存在；另一条兜底是竞速时起的。
 */
export function polishAttemptSlots(
  result: Pick<PolishRaceResult, 'attempts' | 'trigger'>
): Array<[PolishAttemptSlot, PolishAttemptReport]> {
  const rewrite = result.trigger === 'interrupted' ? result.attempts.at(-1) : undefined;
  const slots: Array<[PolishAttemptSlot, PolishAttemptReport | undefined]> = [
    ['primary', result.attempts.find((item) => item.role === 'primary')],
    ['fallback', result.attempts.find((item) => item.role === 'fallback' && item !== rewrite)],
    ['rewrite', rewrite],
  ];
  return slots.filter((slot): slot is [PolishAttemptSlot, PolishAttemptReport] => !!slot[1]);
}

/**
 * 日志用：把每一路的报告拍平成顶层基本类型字段（primaryFirstTokenMs、fallbackEnd、rewriteHttpStatus…）。
 * safe-log 会整个丢掉对象数组，直接记 attempts 时每一路的首字和结局都进不了 Railway。
 */
export function polishAttemptLogFields(
  result: Pick<PolishRaceResult, 'attempts' | 'trigger'>
): Record<string, PolishLogValue> {
  const fields: Record<string, PolishLogValue> = {};
  for (const [slot, report] of polishAttemptSlots(result)) {
    fields[`${slot}Model`] = report.model;
    fields[`${slot}HttpStatus`] = report.httpStatus;
    fields[`${slot}FirstTokenMs`] = report.firstTokenMs;
    fields[`${slot}FirstThinkingMs`] = report.firstThinkingMs;
    fields[`${slot}ThinkingChars`] = report.thinkingChars;
    fields[`${slot}MaxGapMs`] = report.maxGapMs;
    fields[`${slot}GenerationId`] = report.generationId;
    fields[`${slot}End`] = report.end;
    fields[`${slot}Refused`] = report.refused;
    if (report.refused) {
      fields[`${slot}RefusalKeyword`] = report.refusalKeyword;
      fields[`${slot}RefusalOpening`] = report.refusalOpening;
      fields[`${slot}RefusedMinor`] = report.refusedMinor;
    }
  }
  return fields;
}
