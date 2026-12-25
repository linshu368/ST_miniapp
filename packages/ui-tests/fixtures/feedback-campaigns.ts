import type {
  ClaimFeedbackShownData,
  FeedbackCampaignPrompt,
  RespondFeedbackCampaignsData,
} from '@miniapp/shared';

export const FEEDBACK_CAMPAIGN_SCENARIOS = {
  'feedback-single': {
    label: '定向反馈弹窗（单份含奖励）',
    description: '首次进站弹出单份定向问卷（+30 星尘），校验字数下限、提交发奖与不再复弹',
    path: '/characters',
  },
  'feedback-multi': {
    label: '定向反馈弹窗（多份合并）',
    description: '2 份定向问卷合入同一弹窗，仅填第一份提交后第二份自动跳过并记入关闭',
    path: '/characters',
  },
  'feedback-zero-reward': {
    label: '定向反馈弹窗（无奖励/关闭）',
    description: '0 奖励问卷不展示金色星尘徽章，提交显示「感谢反馈」或直接关闭不再复弹',
    path: '/characters',
  },
} as const;

export const FEEDBACK_IDS = {
  primary: 'f1000000-0000-4000-8000-000000000001',
  secondary: 'f1000000-0000-4000-8000-000000000002',
  zeroReward: 'f1000000-0000-4000-8000-000000000003',
} as const;

interface CampaignEntry {
  prompt: FeedbackCampaignPrompt;
  status: 'pending' | 'shown' | 'dismissed' | 'submitted';
  answer?: string;
}

function seedCampaigns(scenario: string): CampaignEntry[] {
  if (scenario === 'feedback-single') {
    return [
      {
        status: 'pending',
        prompt: {
          id: FEEDBACK_IDS.primary,
          title: '聊聊你最近的使用体验',
          body: '我们正在优化新版本对话体验，欢迎告诉我们你最希望改进的 1 个细节。',
          placeholder: '写下你的真实感受（至少 10 字）…',
          min_chars: 10,
          max_chars: 200,
          reward_credits: 30,
        },
      },
    ];
  }
  if (scenario === 'feedback-multi') {
    return [
      {
        status: 'pending',
        prompt: {
          id: FEEDBACK_IDS.primary,
          title: '对话速度与流畅度体验',
          body: '最近在角色对话中，回复速度和排版是否让你满意？',
          placeholder: '分享你的体验…',
          min_chars: 5,
          max_chars: 200,
          reward_credits: 30,
        },
      },
      {
        status: 'pending',
        prompt: {
          id: FEEDBACK_IDS.secondary,
          title: '新角色推荐偏好',
          body: '你还希望在大厅看到哪类题材的角色？',
          placeholder: '写下题材或关键词…',
          min_chars: 5,
          max_chars: 200,
          reward_credits: 20,
        },
      },
    ];
  }
  if (scenario === 'feedback-zero-reward') {
    return [
      {
        status: 'pending',
        prompt: {
          id: FEEDBACK_IDS.zeroReward,
          title: '简短体验回访',
          body: '如果方便的话，用一句话告诉我们你最常使用的功能。',
          placeholder: '写下一句话即可…',
          min_chars: 2,
          max_chars: 200,
          reward_credits: 0,
        },
      },
    ];
  }
  return [];
}

export function createFeedbackCampaignFixture() {
  let entries: CampaignEntry[] = [];

  return {
    reset(scenario: string) {
      entries = seedCampaigns(scenario);
    },
    pendingPrompts(): FeedbackCampaignPrompt[] {
      return entries.filter((item) => item.status === 'pending').map((item) => item.prompt);
    },
    handle(
      method: string,
      path: string,
      body: unknown,
      onGrantCredits: (amount: number) => void
    ): unknown | undefined {
      if (path === '/api/feedback-campaigns/shown' && method === 'POST') {
        const req = (body ?? {}) as { campaign_ids?: unknown };
        const ids = Array.isArray(req.campaign_ids) ? req.campaign_ids : [];
        const claimed: string[] = [];
        for (const entry of entries) {
          if (entry.status === 'pending' && ids.includes(entry.prompt.id)) {
            entry.status = 'shown';
            claimed.push(entry.prompt.id);
          }
        }
        return { claimed_ids: claimed } satisfies ClaimFeedbackShownData;
      }

      if (path === '/api/feedback-campaigns/respond' && method === 'POST') {
        const req = (body ?? {}) as {
          answers?: Array<{ campaign_id: string; answer: string }>;
          dismissed?: string[];
        };
        const results: RespondFeedbackCampaignsData['results'] = [];
        let totalCredits = 0;

        for (const item of req.answers ?? []) {
          const entry = entries.find((e) => e.prompt.id === item.campaign_id);
          if (!entry) continue;
          if (entry.status === 'submitted') {
            results.push({ campaign_id: entry.prompt.id, status: 'already_submitted', credits: 0 });
            continue;
          }
          entry.status = 'submitted';
          entry.answer = item.answer;
          const granted = entry.prompt.reward_credits;
          totalCredits += granted;
          results.push({ campaign_id: entry.prompt.id, status: 'submitted', credits: granted });
        }

        for (const id of req.dismissed ?? []) {
          const entry = entries.find((e) => e.prompt.id === id);
          if (entry && (entry.status === 'pending' || entry.status === 'shown')) {
            entry.status = 'dismissed';
          }
        }

        if (totalCredits > 0) onGrantCredits(totalCredits);
        return { results, total_credits: totalCredits } satisfies RespondFeedbackCampaignsData;
      }

      return undefined;
    },
  };
}
