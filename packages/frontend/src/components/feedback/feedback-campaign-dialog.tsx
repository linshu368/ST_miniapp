'use client';

import { useMemo, useState } from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { Sparkles, X } from 'lucide-react';
import type { FeedbackCampaignPrompt } from '@miniapp/shared';

import { useRespondFeedbackCampaignsMutation } from '@/lib/api/feedback-campaigns';
import {
  evaluateFeedbackSubmission,
  formatFeedbackRewardToast,
  type FeedbackAnswerValidation,
} from '@/lib/feedback/entry-selection';
import { currentClientSurface } from '@/lib/policy/defaults';
import { cn } from '@/lib/utils';

export interface FeedbackCampaignDialogProps {
  prompts: FeedbackCampaignPrompt[];
  onClose: (toastMessage?: string) => void;
}

function RewardBadge({ credits, prefix = '' }: { credits: number; prefix?: string }) {
  if (credits <= 0) return null;
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[#d9b48a]/45 bg-[#2b241f] px-2 py-0.5 text-[11px] font-semibold text-[#f0d3a8]">
      <Sparkles className="h-3 w-3" aria-hidden />
      <span>
        {prefix}+{credits} 星尘
      </span>
    </span>
  );
}

function FeedbackDialogHeader({
  single,
  count,
  maxReward,
  disabled,
  onDismiss,
}: {
  single: FeedbackCampaignPrompt | null;
  count: number;
  maxReward: number;
  disabled: boolean;
  onDismiss: () => void;
}) {
  return (
    <div className="flex shrink-0 items-start justify-between gap-2.5 bg-gradient-to-b from-primary/15 via-transparent to-transparent px-4 pb-2.5 pt-3.5">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-accent px-2 py-0.5 text-xs font-semibold text-primary">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" />
            {single ? '定向邀请反馈' : `定向反馈 · ${count} 份问卷`}
          </span>
          <RewardBadge credits={maxReward} prefix={single ? '' : '最高 '} />
        </div>
        <DialogPrimitive.Title className="line-clamp-2 text-[15px] font-bold leading-snug text-foreground">
          {single ? single.title : '邀请你参与反馈'}
        </DialogPrimitive.Title>
        {!single ? (
          <p className="text-[11px] text-muted-foreground">
            填写任意一项即可提交，未填项将自动跳过
          </p>
        ) : null}
      </div>

      <button
        type="button"
        data-feedback-close
        disabled={disabled}
        onClick={onDismiss}
        aria-label="关闭"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border/80 bg-secondary text-foreground/80 transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <X className="h-4 w-4" aria-hidden />
      </button>
    </div>
  );
}

function CampaignInputCard({
  prompt,
  value,
  validation,
  single,
  disabled,
  onChange,
}: {
  prompt: FeedbackCampaignPrompt;
  value: string;
  validation: FeedbackAnswerValidation;
  single: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const showError = validation.status === 'too_short' || validation.status === 'too_long';
  return (
    <article
      data-feedback-card={prompt.id}
      className={cn(
        single
          ? 'space-y-2.5'
          : 'space-y-2 rounded-2xl border border-border/80 bg-background/45 p-3'
      )}
    >
      {!single ? (
        <div className="flex items-start justify-between gap-2">
          <h3 className="text-[13.5px] font-bold leading-snug text-foreground">{prompt.title}</h3>
          <RewardBadge credits={prompt.reward_credits} />
        </div>
      ) : null}

      <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/90">
        {prompt.body}
      </p>

      <div className="space-y-1">
        <textarea
          rows={single ? 4 : 3}
          value={value}
          disabled={disabled}
          maxLength={prompt.max_chars + 100}
          placeholder={prompt.placeholder || '写下你的想法…'}
          aria-label={prompt.title}
          onChange={(event) => onChange(event.target.value)}
          className={cn(
            'w-full resize-none rounded-xl border bg-background/80 px-3 py-2 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
            showError ? 'border-destructive focus-visible:ring-destructive' : 'border-border'
          )}
        />
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span className={showError ? 'font-medium text-destructive' : 'text-muted-foreground'}>
            {showError
              ? validation.errorText
              : prompt.min_chars > 0
                ? `至少 ${prompt.min_chars} 字`
                : '选填或直接输入'}
          </span>
          <span
            className={cn(
              'tabular-nums',
              validation.status === 'too_long'
                ? 'font-semibold text-destructive'
                : 'text-muted-foreground'
            )}
          >
            {validation.length}/{prompt.max_chars}
          </span>
        </div>
      </div>
    </article>
  );
}

export function FeedbackCampaignDialog({ prompts, onClose }: FeedbackCampaignDialogProps) {
  const respond = useRespondFeedbackCampaignsMutation();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const surface = currentClientSurface();

  const single = prompts.length === 1 ? prompts[0]! : null;
  const maxReward = useMemo(
    () => prompts.reduce((sum, item) => sum + item.reward_credits, 0),
    [prompts]
  );
  const summary = useMemo(
    () => evaluateFeedbackSubmission(surface, prompts, drafts),
    [surface, prompts, drafts]
  );

  const handleDismiss = () => {
    if (respond.isPending) return;
    respond.mutate({ surface, answers: [], dismissed: prompts.map((item) => item.id) });
    onClose();
  };

  const handleSubmit = async () => {
    if (!summary.canSubmit || respond.isPending) return;
    setSubmitError(null);
    try {
      const result = await respond.mutateAsync(summary.payload);
      onClose(formatFeedbackRewardToast(result.total_credits));
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : '提交失败，请重试');
    }
  };

  const submitLabel = respond.isPending
    ? '提交中…'
    : summary.earnedReward > 0
      ? `提交并领取 +${summary.earnedReward} 星尘`
      : '提交反馈';

  return (
    <DialogPrimitive.Root open onOpenChange={(open) => !open && handleDismiss()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay
          onClick={handleDismiss}
          className="fixed inset-0 z-[10020] bg-black/75 data-[state=open]:animate-in data-[state=open]:fade-in-0"
        />
        <DialogPrimitive.Content
          data-feedback-campaign-dialog
          aria-describedby={undefined}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className={cn(
            'fixed left-1/2 top-1/2 z-[10021] flex max-h-[82dvh] w-[calc(100%-32px)] max-w-[368px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[24px]',
            'border border-border bg-card text-foreground shadow-[0_24px_60px_rgba(0,0,0,0.55)]',
            'data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'
          )}
        >
          <FeedbackDialogHeader
            single={single}
            count={prompts.length}
            maxReward={maxReward}
            disabled={respond.isPending}
            onDismiss={handleDismiss}
          />
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-3.5">
            <div className={single ? undefined : 'space-y-3'}>
              {prompts.map((prompt) => (
                <CampaignInputCard
                  key={prompt.id}
                  prompt={prompt}
                  value={drafts[prompt.id] ?? ''}
                  validation={summary.validations[prompt.id]!}
                  single={Boolean(single)}
                  disabled={respond.isPending}
                  onChange={(next) => {
                    setSubmitError(null);
                    setDrafts((prev) => ({ ...prev, [prompt.id]: next }));
                  }}
                />
              ))}
            </div>
          </div>
          <div className="shrink-0 space-y-2 border-t border-border bg-card px-4 py-3">
            {submitError ? (
              <p role="alert" className="text-center text-xs font-medium text-destructive">
                {submitError}
              </p>
            ) : null}
            <button
              type="button"
              data-feedback-submit
              disabled={!summary.canSubmit || respond.isPending}
              onClick={() => void handleSubmit()}
              className="h-10 w-full rounded-xl bg-primary text-sm font-bold text-primary-foreground transition-opacity hover:opacity-90 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitLabel}
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
