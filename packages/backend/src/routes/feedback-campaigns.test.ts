import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminFeedbackCampaign, FeedbackCampaignPrompt } from '@miniapp/shared';

const USER_ID = '00000000-0000-4000-8000-000000000099';
const ADMIN_ID = '00000000-0000-4000-8000-0000000000aa';
const CAMPAIGN_1 = '10000000-0000-4000-8000-000000000001';
const CAMPAIGN_2 = '10000000-0000-4000-8000-000000000002';

const repoMocks = vi.hoisted(() => ({
  fetchPendingFeedbackCampaigns: vi.fn(),
  claimFeedbackCampaignsShownDb: vi.fn(),
  respondFeedbackCampaignsDb: vi.fn(),
  listAdminFeedbackCampaignsDb: vi.fn(),
  getAdminFeedbackCampaignDb: vi.fn(),
  createAdminFeedbackCampaignDb: vi.fn(),
  updateDraftFeedbackCampaignDb: vi.fn(),
  updatePublishedFeedbackCampaignDb: vi.fn(),
  deleteDraftFeedbackCampaignDb: vi.fn(),
  resolveFeedbackCampaignTargetsDb: vi.fn(),
  publishFeedbackCampaignDb: vi.fn(),
  endFeedbackCampaignDb: vi.fn(),
  listAdminFeedbackDeliveriesDb: vi.fn(),
}));

const dbMocks = vi.hoisted(() => ({
  queryRestShapedRows: vi.fn(),
}));

const adminAccessMocks = vi.hoisted(() => ({
  actor: {
    userId: '00000000-0000-4000-8000-0000000000aa',
    email: 'ops@example.com',
    role: 'admin' as 'admin' | 'viewer',
  },
}));

vi.mock('../features/feedback-campaigns/repository.js', () => repoMocks);

vi.mock('../lib/db.js', () => ({
  prisma: {},
  queryRestShapedRows: dbMocks.queryRestShapedRows,
  callDbFunction: vi.fn(),
}));

vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: vi.fn(async () => ({
    id: USER_ID,
    created_at: '2026-01-01T00:00:00.000Z',
  })),
}));

vi.mock('../middleware/product-auth.js', () => ({
  requireProductAuth: vi.fn(async (request: { user?: unknown }) => {
    request.user = { id: USER_ID, authMethod: 'email' };
  }),
}));

vi.mock('../features/admin-access/session.js', () => ({
  authorizeAdminOperator: vi.fn(async (_req, reply, mode: 'read' | 'write') => {
    if (mode === 'write' && adminAccessMocks.actor.role === 'viewer') {
      reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: '无写权限' },
      });
      return false;
    }
    return true;
  }),
  authorizeAdminActor: vi.fn(async (_req, reply, mode: 'read' | 'write') => {
    if (mode === 'write' && adminAccessMocks.actor.role === 'viewer') {
      reply.status(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: '无写权限' },
      });
      return null;
    }
    return adminAccessMocks.actor;
  }),
}));

import notificationRoutes from './notifications.js';
import feedbackCampaignRoutes from './feedback-campaigns.js';
import adminFeedbackCampaignRoutes from './admin-feedback-campaigns.js';

function sampleCampaign(overrides: Partial<AdminFeedbackCampaign> = {}): AdminFeedbackCampaign {
  return {
    id: CAMPAIGN_1,
    name: 'v2.4 体验调研',
    title: '聊聊最近的使用体验',
    body: '请告诉我们你最希望改进的地方',
    placeholder: '写下你的想法…',
    min_chars: 10,
    max_chars: 500,
    reward_credits: 30,
    surfaces: ['telegram', 'web'],
    target_tg_ids: ['123456'],
    target_emails: ['alice@example.com'],
    starts_at: '2026-12-23T00:00:00.000Z',
    ends_at: null,
    status: 'draft',
    published_at: null,
    ended_at: null,
    created_at: '2026-12-23T00:00:00.000Z',
    updated_at: '2026-12-23T00:00:00.000Z',
    stats: {
      target_count: 0,
      pending_count: 0,
      shown_count: 0,
      dismissed_count: 0,
      submitted_count: 0,
      total_credits_granted: 0,
    },
    ...overrides,
  };
}

describe('feedback campaigns routes & entry-digest integration', () => {
  let logRecords: Array<Record<string, unknown>>;

  function createTestApp() {
    logRecords = [];
    const stream = {
      write(chunk: string) {
        try {
          logRecords.push(JSON.parse(chunk) as Record<string, unknown>);
        } catch {
          // ignore non-json
        }
      },
    };
    const app = Fastify({ logger: { level: 'info', stream } });
    return app;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    adminAccessMocks.actor = { userId: ADMIN_ID, email: 'ops@example.com', role: 'admin' };
    dbMocks.queryRestShapedRows.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('GET /api/notifications/entry-digest', () => {
    it('omits feedback_campaigns when surface query param is absent', async () => {
      const app = createTestApp();
      await app.register(notificationRoutes);

      const res = await app.inject({ method: 'GET', url: '/api/notifications/entry-digest' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.success).toBe(true);
      expect(body.data.feedback_campaigns).toBeUndefined();
      expect(repoMocks.fetchPendingFeedbackCampaigns).not.toHaveBeenCalled();
    });

    it('returns feedback_campaigns when surface is valid', async () => {
      const prompt: FeedbackCampaignPrompt = {
        id: CAMPAIGN_1,
        title: '体验问卷',
        body: '说说你的建议',
        placeholder: '输入内容',
        min_chars: 10,
        max_chars: 500,
        reward_credits: 30,
      };
      repoMocks.fetchPendingFeedbackCampaigns.mockResolvedValue([prompt]);

      const app = createTestApp();
      await app.register(notificationRoutes);

      const res = await app.inject({
        method: 'GET',
        url: '/api/notifications/entry-digest?surface=web',
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      expect(res.json().data.feedback_campaigns).toEqual([prompt]);
    });

    it('degrades feedback_campaigns to [] and logs warn without failing announcements on timeout/error', async () => {
      const timeoutErr = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
      repoMocks.fetchPendingFeedbackCampaigns.mockRejectedValue(timeoutErr);

      const app = createTestApp();
      await app.register(notificationRoutes);

      const res = await app.inject({
        method: 'GET',
        url: '/api/notifications/entry-digest?surface=android',
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data.feedback_campaigns).toEqual([]);
      expect(
        logRecords.some(
          (entry) =>
            entry.event === 'feedback_campaign.pending_degraded' &&
            entry.reason === 'timeout' &&
            entry.outcome === 'timed_out'
        )
      ).toBe(true);
    });
  });

  describe('User endpoints (/api/feedback-campaigns/*)', () => {
    it('claims shown ids and returns 400 for invalid body / 503 for DB failure', async () => {
      const app = createTestApp();
      await app.register(feedbackCampaignRoutes);

      const badRes = await app.inject({
        method: 'POST',
        url: '/api/feedback-campaigns/shown',
        payload: { surface: 'ios', campaign_ids: [] },
      });
      expect(badRes.statusCode).toBe(400);

      repoMocks.claimFeedbackCampaignsShownDb.mockResolvedValueOnce([CAMPAIGN_1]);
      const okRes = await app.inject({
        method: 'POST',
        url: '/api/feedback-campaigns/shown',
        payload: { surface: 'telegram', campaign_ids: [CAMPAIGN_1, CAMPAIGN_2] },
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data).toEqual({ claimed_ids: [CAMPAIGN_1] });

      repoMocks.claimFeedbackCampaignsShownDb.mockRejectedValueOnce(new Error('db down'));
      const errRes = await app.inject({
        method: 'POST',
        url: '/api/feedback-campaigns/shown',
        payload: { surface: 'telegram', campaign_ids: [CAMPAIGN_1] },
      });
      expect(errRes.statusCode).toBe(503);
      expect(errRes.json().error.code).toBe('SERVICE_UNAVAILABLE');
    });

    it('submits answers, logs reward_granted, and never logs answer text or PII', async () => {
      const secretAnswer = 'SUPER_SECRET_USER_FEEDBACK_CONTENT_998877';
      repoMocks.respondFeedbackCampaignsDb.mockResolvedValueOnce({
        results: [
          {
            campaign_id: CAMPAIGN_1,
            status: 'submitted',
            credits: 30,
            ledger_id: '20000000-0000-4000-8000-000000000001',
          },
        ],
        totalCredits: 30,
      });

      const app = createTestApp();
      await app.register(feedbackCampaignRoutes);

      const res = await app.inject({
        method: 'POST',
        url: '/api/feedback-campaigns/respond',
        payload: {
          surface: 'web',
          answers: [{ campaign_id: CAMPAIGN_1, answer: secretAnswer }],
          dismissed: [CAMPAIGN_2],
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({
        results: [{ campaign_id: CAMPAIGN_1, status: 'submitted', credits: 30 }],
        total_credits: 30,
      });

      const serializedLogs = JSON.stringify(logRecords);
      expect(serializedLogs).not.toContain(secretAnswer);
      expect(
        logRecords.some(
          (entry) =>
            entry.event === 'feedback_campaign.reward_granted' &&
            entry.credits === 30 &&
            entry.ledger_id === '20000000-0000-4000-8000-000000000001'
        )
      ).toBe(true);
    });

    it('maps PostgreSQL 22023 invalid answer length to 400 BAD_REQUEST', async () => {
      repoMocks.respondFeedbackCampaignsDb.mockRejectedValueOnce(
        Object.assign(new Error('FEEDBACK_ANSWER_LENGTH_INVALID'), { code: '22023' })
      );
      const app = createTestApp();
      await app.register(feedbackCampaignRoutes);

      const res = await app.inject({
        method: 'POST',
        url: '/api/feedback-campaigns/respond',
        payload: {
          surface: 'web',
          answers: [{ campaign_id: CAMPAIGN_1, answer: '短' }],
          dismissed: [],
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('BAD_REQUEST');
    });
  });

  describe('Admin endpoints (/api/admin/feedback-campaigns*)', () => {
    it('allows viewer read and rejects viewer write with 403', async () => {
      adminAccessMocks.actor = { userId: ADMIN_ID, email: 'viewer@example.com', role: 'viewer' };
      repoMocks.listAdminFeedbackCampaignsDb.mockResolvedValueOnce([sampleCampaign()]);

      const app = createTestApp();
      await app.register(adminFeedbackCampaignRoutes);

      const readRes = await app.inject({ method: 'GET', url: '/api/admin/feedback-campaigns' });
      expect(readRes.statusCode).toBe(200);
      expect(readRes.json().data.items).toHaveLength(1);

      const writeRes = await app.inject({
        method: 'POST',
        url: '/api/admin/feedback-campaigns',
        payload: {
          name: '测试',
          title: '标题',
          body: '正文',
          surfaces: ['web'],
          target_tg_ids: ['123'],
        },
      });
      expect(writeRes.statusCode).toBe(403);
    });

    it('rejects frozen field updates on published campaign with 422 CAMPAIGN_FROZEN and allows name/ends_at', async () => {
      repoMocks.getAdminFeedbackCampaignDb
        .mockResolvedValueOnce(
          sampleCampaign({ status: 'published', published_at: '2026-12-23T01:00:00.000Z' })
        )
        .mockResolvedValueOnce(
          sampleCampaign({ status: 'published', published_at: '2026-12-23T01:00:00.000Z' })
        )
        .mockResolvedValueOnce(
          sampleCampaign({
            status: 'published',
            name: '改名后',
            published_at: '2026-12-23T01:00:00.000Z',
          })
        );
      repoMocks.updatePublishedFeedbackCampaignDb.mockResolvedValueOnce(true);

      const app = createTestApp();
      await app.register(adminFeedbackCampaignRoutes);

      const frozenRes = await app.inject({
        method: 'PUT',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}`,
        payload: { title: '试图修改冻结标题' },
      });
      expect(frozenRes.statusCode).toBe(422);
      expect(frozenRes.json().error.code).toBe('CAMPAIGN_FROZEN');

      const allowedRes = await app.inject({
        method: 'PUT',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}`,
        payload: { name: '改名后', ends_at: '2026-12-30T00:00:00.000Z' },
      });
      expect(allowedRes.statusCode).toBe(200);
      expect(allowedRes.json().data.name).toBe('改名后');
    });

    it('maps publish fingerprint mismatch to 409 TARGET_CHANGED and succeeds on matching publish', async () => {
      const fp = 'a'.repeat(32);
      repoMocks.publishFeedbackCampaignDb.mockRejectedValueOnce(
        new Error('target_changed: fingerprint mismatch')
      );
      const app = createTestApp();
      await app.register(adminFeedbackCampaignRoutes);

      const conflictRes = await app.inject({
        method: 'POST',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}/publish`,
        payload: { expected_fingerprint: fp },
      });
      expect(conflictRes.statusCode).toBe(409);
      expect(conflictRes.json().error.code).toBe('TARGET_CHANGED');

      repoMocks.publishFeedbackCampaignDb.mockResolvedValueOnce({
        campaign_id: CAMPAIGN_1,
        matched_count: 2,
        published_at: '2026-12-23T01:00:00.000Z',
        fingerprint: fp,
      });
      const okRes = await app.inject({
        method: 'POST',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}/publish`,
        payload: { expected_fingerprint: fp },
      });
      expect(okRes.statusCode).toBe(200);
      expect(okRes.json().data.matched_count).toBe(2);
    });

    it('rejects deleting non-draft campaign with 422 CAMPAIGN_FROZEN and supports deliveries filter', async () => {
      repoMocks.deleteDraftFeedbackCampaignDb.mockResolvedValueOnce('not_draft');
      repoMocks.getAdminFeedbackCampaignDb.mockResolvedValueOnce(
        sampleCampaign({ status: 'published' })
      );
      repoMocks.listAdminFeedbackDeliveriesDb.mockResolvedValueOnce({
        items: [],
        next_cursor: null,
      });

      const app = createTestApp();
      await app.register(adminFeedbackCampaignRoutes);

      const delRes = await app.inject({
        method: 'DELETE',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}`,
      });
      expect(delRes.statusCode).toBe(422);
      expect(delRes.json().error.code).toBe('CAMPAIGN_FROZEN');

      const badFilter = await app.inject({
        method: 'GET',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}/deliveries?status=invalid`,
      });
      expect(badFilter.statusCode).toBe(400);

      const listRes = await app.inject({
        method: 'GET',
        url: `/api/admin/feedback-campaigns/${CAMPAIGN_1}/deliveries?status=submitted&limit=20`,
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().data).toEqual({ items: [], next_cursor: null });
    });
  });
});
