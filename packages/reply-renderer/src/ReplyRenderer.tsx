'use client';

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { replaceUserPlaceholder } from '@miniapp/shared';

import { BASE_CSS } from './base-css';
import { composeAppliedView, renderOriginalBody, SHARED_REPLY_BASE_CSS } from './compose';
import { ReplyInteractiveContext } from './interactive-context';
import { RICH_REPLY_BODY_SCOPE_ID, ruleScopeClass } from './scope-class';
import type { ReplyChoicePayload, ReplyRendererProps } from './types';
import type { WorkerOutcome } from './worker-protocol';
import { retainReplyWorker, runReplyPostprocess } from './worker-scheduler';

type Phase =
  | { signature: string; kind: 'pending' }
  | { signature: string; kind: 'original'; reason: string }
  | { signature: string; kind: 'ready'; outcome: WorkerOutcome };

const OUTCOME_CACHE_MAX = 200;
const OPEN_STORE_CACHE_MAX = 200;
/**
 * 仅缓存已成功应用的编译产物（WorkerOutcome 为纯确定性结果）：
 * 历史消息离屏脱水后滚回视口重新挂载时同步命中，避免重新唤醒 Worker 与闪烁原文。
 * 失败/超时结果不入缓存，确保重挂载可自然恢复。
 */
const outcomeCache = new Map<string, WorkerOutcome>();
/** 离屏脱水重挂载时保留折叠块展开状态，按 scopeKey 有界 LRU 存放。 */
const openStoreCache = new Map<string, Map<string, boolean>>();

function readCachedOutcome(signature: string): WorkerOutcome | undefined {
  const hit = outcomeCache.get(signature);
  if (!hit) return undefined;
  outcomeCache.delete(signature);
  outcomeCache.set(signature, hit);
  return hit;
}

function writeCachedOutcome(signature: string, outcome: WorkerOutcome): void {
  if (outcome.result.status !== 'applied') return;
  if (outcomeCache.has(signature)) outcomeCache.delete(signature);
  while (outcomeCache.size >= OUTCOME_CACHE_MAX) {
    const oldest = outcomeCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    outcomeCache.delete(oldest);
  }
  outcomeCache.set(signature, outcome);
}

function getPersistentOpenStore(scopeKey: string): Map<string, boolean> {
  const hit = openStoreCache.get(scopeKey);
  if (hit) {
    openStoreCache.delete(scopeKey);
    openStoreCache.set(scopeKey, hit);
    return hit;
  }
  while (openStoreCache.size >= OPEN_STORE_CACHE_MAX) {
    const oldest = openStoreCache.keys().next().value as string | undefined;
    if (oldest === undefined) break;
    openStoreCache.delete(oldest);
  }
  const created = new Map<string, boolean>();
  openStoreCache.set(scopeKey, created);
  return created;
}

const artifactIds = new WeakMap<object, number>();
let nextArtifactId = 0;

function contentDigest(content: string): string {
  // 轻量双 32-bit FNV-1a 摘要 + 长度，避免在 outcomeCache 中把整篇数 KB 正文直接当作 Map 键。
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < content.length; i += 1) {
    const code = content.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${content.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

function buildOutcomeSignature(scopeKey: string, content: string, artifactKey: string): string {
  return `${scopeKey}\0${contentDigest(content)}\0${artifactKey}`;
}

/** 供离屏复水路径同步检测是否已有编译产物缓存，命中时可跳过 IntersectionObserver 首帧占位直接挂载。 */
export function hasCompiledReplyCache(input: {
  content: string;
  artifact: unknown;
  messageKey: string;
}): boolean {
  if (input.artifact == null) return false;
  const sig = buildOutcomeSignature(
    input.messageKey,
    input.content,
    artifactSignature(input.artifact)
  );
  return outcomeCache.has(sig);
}

function initialPhase(signature: string, artifact: unknown): Phase {
  if (artifact == null) return { signature, kind: 'original', reason: 'NO_ARTIFACT' };
  const cached = readCachedOutcome(signature);
  return cached ? { signature, kind: 'ready', outcome: cached } : { signature, kind: 'pending' };
}

function useReplyWorkerPhase(
  content: string,
  artifact: unknown,
  scopeKey: string,
  artifactKey: string,
  signature: string
): Phase {
  const [phase, setPhase] = useState<Phase>(() => initialPhase(signature, artifact));
  const artifactRef = useRef(artifact);
  artifactRef.current = artifact;

  useEffect(() => {
    const currentArtifact = artifactRef.current;
    if (currentArtifact == null) {
      setPhase((prev) =>
        prev.signature === signature && prev.kind === 'original'
          ? prev
          : { signature, kind: 'original', reason: 'NO_ARTIFACT' }
      );
      return;
    }
    const cached = readCachedOutcome(signature);
    if (cached) {
      setPhase((prev) =>
        prev.signature === signature && prev.kind === 'ready' && prev.outcome === cached
          ? prev
          : { signature, kind: 'ready', outcome: cached }
      );
      return;
    }
    setPhase((prev) =>
      prev.signature === signature && prev.kind === 'pending'
        ? prev
        : { signature, kind: 'pending' }
    );
    let active = true;
    const release = retainReplyWorker();
    const job = runReplyPostprocess({ content, artifact: currentArtifact, messageKey: scopeKey });
    void job.promise.then((outcome) => {
      if (outcome.result.status === 'applied') writeCachedOutcome(signature, outcome);
      if (!active) return;
      setPhase({ signature, kind: 'ready', outcome });
    });
    return () => {
      active = false;
      job.cancel();
      release();
    };
  }, [artifactKey, content, scopeKey, signature]);

  return phase.signature === signature ? phase : initialPhase(signature, artifact);
}

function ReplyRendererInner(props: ReplyRendererProps) {
  const autoKey = useId();
  const scopeKey = props.messageKey ?? autoKey;
  const artifactKey = useMemo(() => artifactSignature(props.artifact), [props.artifact]);
  const signature = useMemo(
    () => buildOutcomeSignature(scopeKey, props.content, artifactKey),
    [scopeKey, props.content, artifactKey]
  );
  const openStore = useMemo(() => getPersistentOpenStore(scopeKey), [scopeKey]);
  const onChoiceRef = useRef(props.onChoice);
  onChoiceRef.current = props.onChoice;
  const onFallbackRef = useRef(props.onFallback);
  onFallbackRef.current = props.onFallback;
  const handleChoice = useCallback((choice: ReplyChoicePayload) => {
    onChoiceRef.current?.(choice);
  }, []);

  const live = useReplyWorkerPhase(props.content, props.artifact, scopeKey, artifactKey, signature);
  const appliedOutcome =
    live.kind === 'ready' && live.outcome.result.status === 'applied' ? live.outcome : null;
  const interactive = props.streaming !== true && props.choiceDisabled !== true;

  const interactiveState = useMemo(
    () => ({ interactive, onChoice: handleChoice }),
    [interactive, handleChoice]
  );

  // interactive/onChoice 改由 ReplyInteractiveContext 下发，发送/收口切禁用态时不再重跑 composeAppliedView。
  const appliedView = useMemo(() => {
    if (!appliedOutcome || appliedOutcome.result.status !== 'applied') return null;
    return composeAppliedView({
      content: props.content,
      displayName: props.displayName,
      segments: appliedOutcome.result.segments,
      css: appliedOutcome.css,
      messageKey: scopeKey,
      interactive: true,
      onChoice: handleChoice,
      openStore,
      detailsDefaultOpen: props.detailsDefaultOpen,
      sharedBaseCss: props.sharedBaseCss,
    });
  }, [
    appliedOutcome,
    props.content,
    props.displayName,
    scopeKey,
    handleChoice,
    openStore,
    props.detailsDefaultOpen,
    props.sharedBaseCss,
  ]);

  const fallbackReason =
    live.kind === 'ready' && live.outcome.result.status !== 'applied'
      ? live.outcome.result.reason
      : undefined;
  useEffect(() => {
    if (!fallbackReason) return;
    try {
      onFallbackRef.current?.(fallbackReason);
    } catch {
      // Diagnostics must not take the already readable original text away.
    }
  }, [signature, fallbackReason]);

  const needsOriginal = live.kind !== 'pending' && (!appliedView || !appliedView.ok);
  const pendingPlain = useMemo(
    () =>
      live.kind === 'pending' ? replaceUserPlaceholder(props.content, props.displayName) : null,
    [live.kind, props.content, props.displayName]
  );
  const originalBody = useMemo(
    () => (needsOriginal ? renderOriginalBody(props.content, props.displayName) : null),
    [needsOriginal, props.content, props.displayName]
  );

  if (live.kind === 'pending') return shell(props, 'pending', undefined, pendingPlain);
  if (!appliedView || !appliedView.ok) {
    const reason =
      live.kind === 'original'
        ? live.reason
        : live.outcome.result.status !== 'applied'
          ? live.outcome.result.reason
          : appliedView?.reason;
    return shell(
      props,
      'original',
      reason,
      <>
        {props.sharedBaseCss ? null : <style>{BASE_CSS}</style>}
        {originalBody}
      </>
    );
  }
  // 「正文」规则的样式以根节点为作用域，只在成功应用 artifact 时挂载。
  return shell(
    props,
    'applied',
    undefined,
    <ReplyInteractiveContext.Provider value={interactiveState}>
      {appliedView.body}
    </ReplyInteractiveContext.Provider>,
    ruleScopeClass(scopeKey, RICH_REPLY_BODY_SCOPE_ID)
  );
}

export const ReplyRenderer = memo(ReplyRendererInner);

/** 列表级单实例基础样式；配合 ReplyRenderer sharedBaseCss 避免每条气泡重复插入基础 <style>。 */
export const ReplySharedStyles = memo(function ReplySharedStyles() {
  return <style data-reply-shared-base="">{SHARED_REPLY_BASE_CSS}</style>;
});

function shell(
  props: ReplyRendererProps,
  state: 'pending' | 'original' | 'applied',
  reason: string | undefined,
  children: ReactNode,
  bodyScope?: string
) {
  const className = ['reply-markdown', bodyScope, props.className].filter(Boolean).join(' ');
  return (
    <div
      className={className}
      data-reply-state={state}
      data-fallback-reason={reason}
      data-theme={props.theme}
      style={props.theme ? { colorScheme: props.theme } : undefined}
    >
      {children}
    </div>
  );
}

function artifactSignature(artifact: unknown): string {
  if (artifact == null) return '';
  if (typeof artifact === 'object') {
    let id = artifactIds.get(artifact);
    if (id === undefined) {
      id = ++nextArtifactId;
      artifactIds.set(artifact, id);
    }
    return `ref:${id}`;
  }
  return String(artifact);
}
