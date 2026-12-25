import { describe, expect, it } from 'vitest';
import {
  AdminFeedbackCampaignInputSchema,
  AdminFeedbackCampaignPublishedUpdateSchema,
  ClaimFeedbackShownRequestSchema,
  FEEDBACK_REWARD_MAX,
  parseFeedbackTargetsText,
  RespondFeedbackCampaignsRequestSchema,
} from '../api/feedback-campaigns.js';

const UUID_1 = '10000000-0000-4000-8000-000000000001';
const UUID_2 = '10000000-0000-4000-8000-000000000002';

describe('feedback-campaigns contracts', () => {
  it('validates draft campaign input bounds and surface enum', () => {
    const okRes = AdminFeedbackCampaignInputSchema.safeParse({
      name: '内测反馈',
      title: '请帮我们改进',
      body: '说说最想优化的地方',
      placeholder: '请输入...',
      min_chars: 2,
      max_chars: 500,
      reward_credits: 30,
      surfaces: ['telegram', 'web'],
      target_tg_ids: ['123456'],
      target_emails: ['Test@Example.com'],
    });
    expect(okRes.success).toBe(true);
    if (okRes.success) {
      expect(okRes.data.target_emails).toEqual(['test@example.com']);
    }

    expect(
      AdminFeedbackCampaignInputSchema.safeParse({
        name: '超额奖励',
        title: '标题',
        body: '正文',
        reward_credits: FEEDBACK_REWARD_MAX + 1,
        surfaces: ['web'],
        target_tg_ids: ['123'],
      }).success
    ).toBe(false);

    expect(
      AdminFeedbackCampaignInputSchema.safeParse({
        name: '空名单',
        title: '标题',
        body: '正文',
        surfaces: ['web'],
        target_tg_ids: [],
        target_emails: [],
      }).success
    ).toBe(false);

    expect(
      AdminFeedbackCampaignInputSchema.safeParse({
        name: '错误字数',
        title: '标题',
        body: '正文',
        min_chars: 100,
        max_chars: 50,
        surfaces: ['android'],
        target_tg_ids: ['123'],
      }).success
    ).toBe(false);
  });

  it('rejects overlapping answers and dismissed campaign_ids', () => {
    expect(
      RespondFeedbackCampaignsRequestSchema.safeParse({
        surface: 'telegram',
        answers: [{ campaign_id: UUID_1, answer: '不错' }],
        dismissed: [UUID_1],
      }).success
    ).toBe(false);

    expect(
      RespondFeedbackCampaignsRequestSchema.safeParse({
        surface: 'web',
        answers: [],
        dismissed: [],
      }).success
    ).toBe(false);

    expect(
      RespondFeedbackCampaignsRequestSchema.safeParse({
        surface: 'android',
        answers: [{ campaign_id: UUID_1, answer: '不错' }],
        dismissed: [UUID_2],
      }).success
    ).toBe(true);
  });

  it('validates shown claim and published update schemas', () => {
    expect(
      ClaimFeedbackShownRequestSchema.safeParse({
        surface: 'web',
        campaign_ids: [UUID_1, UUID_1],
      }).success
    ).toBe(false);

    expect(AdminFeedbackCampaignPublishedUpdateSchema.safeParse({}).success).toBe(false);
    expect(
      AdminFeedbackCampaignPublishedUpdateSchema.safeParse({ name: '新名称', ends_at: null })
        .success
    ).toBe(true);
  });

  it('parses mixed tg_id and email text with deduplication', () => {
    const parsed = parseFeedbackTargetsText(
      '10001, User@Test.com\n10001；bad_entry\nuser@test.com'
    );
    expect(parsed).toEqual({
      tgIds: ['10001'],
      emails: ['user@test.com'],
      invalid: ['bad_entry'],
    });
  });
});
