'use client';

import { useRef, useState } from 'react';
import { ArrowRight, CheckCircle2, Headset, LoaderCircle } from 'lucide-react';
import {
  PLAYER_ASSISTANT_HANDOFF_MARKER,
  PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS,
  PLAYER_ASSISTANT_STAGE_MAX_MESSAGES,
  countPlayerAssistantCompletedRounds,
  type PlayerAssistantChatMessage,
  type PlayerAssistantPageContext,
} from '@miniapp/shared';
import { usePlayerAssistantHandoffMutation } from '@/lib/api/player-assistant';
import type { PlayerAssistantUiMessage } from '@/stores/player-assistant-store';

/** 玩家提问包含「人工」等明确人工诉求关键词时触发按需露出（仍需满足至少 3 轮有效问答）。 */
const EXPLICIT_HUMAN_REQUEST_RE = /人工|联系客服|找客服|真人客服|找真人|提\s*bug|反馈\s*bug/i;

/** 剥离 AI 回复中用于控制前端展示的受控标记（含任意长度的流式末尾半截标记），避免对玩家露出原串。 */
export function stripPlayerHandoffMarker(content: string): string {
  let clean = content.split(PLAYER_ASSISTANT_HANDOFF_MARKER).join('');
  const maxPrefix = Math.min(clean.length, PLAYER_ASSISTANT_HANDOFF_MARKER.length - 1);
  for (let len = maxPrefix; len >= 2; len -= 1) {
    if (clean.endsWith(PLAYER_ASSISTANT_HANDOFF_MARKER.slice(0, len))) {
      clean = clean.slice(0, -len);
      break;
    }
  }
  return clean.trimEnd();
}

/**
 * 自助优先的智能转人工露出条件（零倒计时、常规问答满 3 轮也绝不自动弹出）：
 * 仅当同时满足：
 * 1) 已完成至少 3 轮有效一问一答；
 * 2) 最新一轮中玩家提到「人工」等诉求，或 AI 判定超出自助范围输出受控标记。
 */
export function shouldOfferPlayerHandoff(
  messages: ReadonlyArray<Pick<PlayerAssistantChatMessage, 'role' | 'content'>>
): boolean {
  if (countPlayerAssistantCompletedRounds(messages) < PLAYER_ASSISTANT_MIN_HANDOFF_ROUNDS) {
    return false;
  }
  const latestAssistant = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant' && m.content.trim().length > 0);
  if (latestAssistant?.content.includes(PLAYER_ASSISTANT_HANDOFF_MARKER)) {
    return true;
  }
  const latestUser = [...messages]
    .reverse()
    .find((m) => m.role === 'user' && m.content.trim().length > 0);
  return Boolean(latestUser && EXPLICIT_HUMAN_REQUEST_RE.test(latestUser.content));
}

function createHandoffUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * 智能按需转人工卡片：
 * - 平时完全隐藏，不显示倒计时、不主动诱导转人工；
 * - 满 3 轮且玩家提到「人工」/ AI 判定需人工跟进时静默露出；
 * - 点击「转人工支持」后立刻同步 AI 对话记录并直接跳转至「人工支持」页面（后续留言全在人工页呈现）；
 * - 人工未及时回复时，玩家仍可随时回到 AI玩法助手无缝继续提问。
 */
export function PlayerAssistantHandoff({
  messages,
  streaming,
  pageContext,
  alreadySubmittedCurrentTurn,
  onTransferred,
  onGoSupport,
}: {
  messages: ReadonlyArray<PlayerAssistantUiMessage>;
  streaming: boolean;
  pageContext?: PlayerAssistantPageContext;
  alreadySubmittedCurrentTurn: boolean;
  onTransferred: (messageId: string) => void;
  onGoSupport: () => void;
}) {
  const [submitError, setSubmitError] = useState('');
  const handoffIdRef = useRef<string | null>(null);
  const mutation = usePlayerAssistantHandoffMutation();

  if (streaming || !shouldOfferPlayerHandoff(messages)) {
    return null;
  }

  if (alreadySubmittedCurrentTurn) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[11.5px]">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-foreground">
          <CheckCircle2 className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">已同步至人工支持 · 等待回复期间仍可继续问我</span>
        </span>
        <button
          type="button"
          onClick={onGoSupport}
          className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary"
        >
          去人工支持
          <ArrowRight className="size-3" aria-hidden />
        </button>
      </div>
    );
  }

  const handleTransferNow = async () => {
    const validMessages = messages
      .map((m) => ({
        role: m.role,
        content: stripPlayerHandoffMarker(m.content).trim().slice(0, 8000),
      }))
      .filter((m) => m.content.length > 0)
      .slice(-PLAYER_ASSISTANT_STAGE_MAX_MESSAGES);
    const latestId =
      [...messages].reverse().find((m) => m.content.trim().length > 0)?.id ??
      messages[messages.length - 1]?.id ??
      '';
    const handoffId = handoffIdRef.current ?? createHandoffUuid();
    handoffIdRef.current = handoffId;
    setSubmitError('');

    try {
      await mutation.mutateAsync({
        handoff_id: handoffId,
        messages: validMessages,
        ...(pageContext ? { pageContext } : {}),
      });
      handoffIdRef.current = null;
      if (latestId) onTransferred(latestId);
      onGoSupport();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : '转接人工支持失败，请稍后重试。');
    }
  };

  return (
    <div className="rounded-2xl border border-border/80 bg-secondary/40 px-3.5 py-2.5 text-[11.5px] text-muted-foreground">
      <p className="leading-5">
        需要人工介入处理时，点下方按钮会直接带走本次排查记录并跳转到「人工支持」页留言；等待回复期间仍可随时回来继续问我。
      </p>
      {submitError ? (
        <p role="alert" className="mt-1.5 text-[11px] text-destructive">
          {submitError}
        </p>
      ) : null}
      <button
        type="button"
        disabled={mutation.isPending}
        onClick={() => void handleTransferNow()}
        className="mt-2 inline-flex items-center gap-1.5 rounded-xl bg-primary px-3 py-1.5 text-[12px] font-medium text-primary-foreground transition-opacity active:opacity-90 disabled:opacity-55"
      >
        {mutation.isPending ? (
          <LoaderCircle className="size-3.5 animate-spin" aria-hidden />
        ) : (
          <Headset className="size-3.5" aria-hidden />
        )}
        {mutation.isPending ? '正在同步记录并跳转…' : '转人工支持并前往留言'}
        {!mutation.isPending ? <ArrowRight className="size-3.5" aria-hidden /> : null}
      </button>
    </div>
  );
}
