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
import { composeAppliedView, renderOriginalBody } from './compose';
import { RICH_REPLY_BODY_SCOPE_ID, ruleScopeClass } from './scope-class';
import type { ReplyChoicePayload, ReplyRendererProps } from './types';
import type { WorkerOutcome } from './worker-protocol';
import { retainReplyWorker, runReplyPostprocess } from './worker-scheduler';

type Phase =
  | { signature: string; kind: 'pending' }
  | { signature: string; kind: 'original'; reason: string }
  | { signature: string; kind: 'ready'; outcome: WorkerOutcome };

function useReplyWorkerPhase(
  content: string,
  artifact: unknown,
  scopeKey: string,
  artifactKey: string,
  signature: string
): Phase {
  const [phase, setPhase] = useState<Phase>({ signature, kind: 'pending' });
  const artifactRef = useRef(artifact);
  artifactRef.current = artifact;

  if (phase.signature !== signature) {
    setPhase({ signature, kind: 'pending' });
  }

  useEffect(() => {
    let active = true;
    const release = retainReplyWorker();
    const currentArtifact = artifactRef.current;
    if (currentArtifact == null) {
      setPhase({ signature, kind: 'original', reason: 'NO_ARTIFACT' });
      return () => {
        active = false;
        release();
      };
    }
    const job = runReplyPostprocess({ content, artifact: currentArtifact, messageKey: scopeKey });
    void job.promise.then((outcome) => {
      if (!active) return;
      setPhase({ signature, kind: 'ready', outcome });
    });
    return () => {
      active = false;
      job.cancel();
      release();
    };
  }, [artifactKey, content, scopeKey, signature]);

  return phase.signature === signature ? phase : { signature, kind: 'pending' };
}

function ReplyRendererInner(props: ReplyRendererProps) {
  const autoKey = useId();
  const scopeKey = props.messageKey ?? autoKey;
  const artifactKey = useMemo(() => artifactSignature(props.artifact), [props.artifact]);
  const signature = `${scopeKey}\0${props.content}\0${artifactKey}`;
  const openStore = useRef(new Map<string, boolean>());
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

  const appliedView = useMemo(() => {
    if (!appliedOutcome || appliedOutcome.result.status !== 'applied') return null;
    return composeAppliedView({
      content: props.content,
      displayName: props.displayName,
      segments: appliedOutcome.result.segments,
      css: appliedOutcome.css,
      messageKey: scopeKey,
      interactive,
      onChoice: handleChoice,
      openStore: openStore.current,
      detailsDefaultOpen: props.detailsDefaultOpen,
    });
  }, [
    appliedOutcome,
    props.content,
    props.displayName,
    scopeKey,
    interactive,
    handleChoice,
    props.detailsDefaultOpen,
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
        <style>{BASE_CSS}</style>
        {originalBody}
      </>
    );
  }
  // 「正文」规则的样式以根节点为作用域，只在成功应用 artifact 时挂载。
  return shell(
    props,
    'applied',
    undefined,
    appliedView.body,
    ruleScopeClass(scopeKey, RICH_REPLY_BODY_SCOPE_ID)
  );
}

export const ReplyRenderer = memo(ReplyRendererInner);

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
  try {
    return JSON.stringify(artifact);
  } catch {
    return 'unserializable';
  }
}
