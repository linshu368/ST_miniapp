import {
  FEEDBACK_CAMPAIGN_MAX_PER_POPUP,
  type ClientSurface,
  type EntryNotificationDigestData,
  type FeedbackCampaignPrompt,
  type RespondFeedbackCampaignsRequest,
} from '@miniapp/shared';

export type FeedbackAnswerStatus = 'empty' | 'too_short' | 'too_long' | 'valid';

export interface FeedbackAnswerValidation {
  status: FeedbackAnswerStatus;
  trimmed: string;
  length: number;
  errorText: string | null;
}

export function selectPendingFeedbackPrompts(
  digest: EntryNotificationDigestData
): FeedbackCampaignPrompt[] | null {
  const list = digest.feedback_campaigns;
  if (!Array.isArray(list) || list.length === 0) return null;
  return list.slice(0, FEEDBACK_CAMPAIGN_MAX_PER_POPUP);
}

export function validateFeedbackAnswer(
  prompt: Pick<FeedbackCampaignPrompt, 'min_chars' | 'max_chars'>,
  rawText: string
): FeedbackAnswerValidation {
  const trimmed = rawText.trim();
  const length = trimmed.length;
  if (length === 0) {
    return { status: 'empty', trimmed, length, errorText: null };
  }
  if (length < prompt.min_chars) {
    return {
      status: 'too_short',
      trimmed,
      length,
      errorText: `至少填写 ${prompt.min_chars} 字（当前 ${length} 字）`,
    };
  }
  if (length > prompt.max_chars) {
    return {
      status: 'too_long',
      trimmed,
      length,
      errorText: `最多填写 ${prompt.max_chars} 字（已超出 ${length - prompt.max_chars} 字）`,
    };
  }
  return { status: 'valid', trimmed, length, errorText: null };
}

export interface FeedbackSubmissionSummary {
  payload: RespondFeedbackCampaignsRequest;
  canSubmit: boolean;
  validCount: number;
  earnedReward: number;
  validations: Record<string, FeedbackAnswerValidation>;
}

export function evaluateFeedbackSubmission(
  surface: ClientSurface,
  prompts: readonly FeedbackCampaignPrompt[],
  drafts: Readonly<Record<string, string>>
): FeedbackSubmissionSummary {
  const validations: Record<string, FeedbackAnswerValidation> = {};
  const answers: RespondFeedbackCampaignsRequest['answers'] = [];
  const dismissedIds: string[] = [];
  let hasInvalid = false;
  let earnedReward = 0;

  for (const prompt of prompts) {
    const result = validateFeedbackAnswer(prompt, drafts[prompt.id] ?? '');
    validations[prompt.id] = result;
    if (result.status === 'valid') {
      answers.push({ campaign_id: prompt.id, answer: result.trimmed });
      earnedReward += prompt.reward_credits;
    } else if (result.status === 'empty') {
      dismissedIds.push(prompt.id);
    } else {
      hasInvalid = true;
    }
  }

  return {
    payload: { surface, answers, dismissed: dismissedIds },
    canSubmit: answers.length >= 1 && !hasInvalid,
    validCount: answers.length,
    earnedReward,
    validations,
  };
}

export function formatFeedbackRewardToast(totalRewardGranted: number): string {
  return totalRewardGranted > 0 ? `+${totalRewardGranted} 星尘已到账` : '感谢反馈';
}
