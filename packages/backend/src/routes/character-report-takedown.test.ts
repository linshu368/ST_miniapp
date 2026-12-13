import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const CHAR_ID = '00000000-0000-4000-8000-000000000011';
const CREATOR_ID = '00000000-0000-4000-8000-000000000077';
const REPORTER_ID = '00000000-0000-4000-8000-000000000099';

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  maybeSingle: vi.fn(),
  rpc: vi.fn(),
  updateListing: vi.fn(),
  insertUserNotification: vi.fn(),
  clearLobbyFeaturedSnapshot: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../platform/config.js', () => ({
  config: {
    csService: { secret: 'shared-cs-secret-123' },
  },
}));

vi.mock('../lib/db.js', () => ({
  prisma: {
    character: { findUnique: mocks.findUnique },
  },
}));

vi.mock('../lib/supabase.js', () => ({
  getDomainDb: () => ({
    from: (table: string) => {
      if (table === 'character_creations') {
        return {
          select: () => ({
            eq: () => ({
              abortSignal: () => ({
                maybeSingle: mocks.maybeSingle,
              }),
            }),
          }),
        };
      }
      if (table === 'character_listings') {
        return {
          update: (payload: unknown) => ({
            eq: (col: string, val: string) => ({
              abortSignal: () => mocks.updateListing(payload, col, val),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    },
    rpc: (fn: string, args: unknown) => ({
      abortSignal: () => mocks.rpc(fn, args),
    }),
  }),
}));

vi.mock('../lib/notifications.js', () => ({
  insertUserNotification: mocks.insertUserNotification,
}));

vi.mock('../features/lobby/featured-snapshot.js', () => ({
  clearLobbyFeaturedSnapshot: mocks.clearLobbyFeaturedSnapshot,
}));

vi.mock('../lib/logger.js', () => ({
  requestLogger: () => ({
    biz: { info: mocks.info },
    sys: { error: mocks.error },
  }),
}));

async function buildTestApp() {
  const { default: characterReportTakedownRoutes } = await import('./character-report-takedown.js');
  const app = Fastify({ logger: false });
  await app.register(characterReportTakedownRoutes);
  await app.ready();
  return app;
}

describe('POST /api/internal/cs/character-report-takedown', () => {
  beforeEach(() => {
    mocks.findUnique.mockReset();
    mocks.maybeSingle.mockReset();
    mocks.rpc.mockReset();
    mocks.updateListing.mockReset();
    mocks.insertUserNotification.mockReset();
    mocks.clearLobbyFeaturedSnapshot.mockReset();

    mocks.findUnique.mockResolvedValue({
      id: CHAR_ID,
      name: '烬雪 · 谢云澜',
      is_test: false,
      listing: { enabled: true, archived_at: null },
    });
    mocks.maybeSingle.mockResolvedValue({
      data: {
        owner_user_id: CREATOR_ID,
        visibility: 'public',
        state: 'ready',
        revision: 4,
        deleted_at: null,
        draft: { name: '烬雪 · 谢云澜' },
      },
      error: null,
    });
    mocks.rpc.mockResolvedValue({ data: {}, error: null });
    mocks.updateListing.mockResolvedValue({ error: null });
    mocks.insertUserNotification.mockResolvedValue(undefined);
  });

  it('rejects requests without matching x-cs-internal-secret', async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/internal/cs/character-report-takedown',
        headers: { 'x-cs-internal-secret': 'wrong' },
        payload: { character_id: CHAR_ID, operator_name: 'ops1' },
      });
      expect(res.statusCode).toBe(401);
      expect(mocks.updateListing).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('switches UGC card to private, locks listing off-shelf, and sends polite notifications to both creator and reporter', async () => {
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/internal/cs/character-report-takedown',
        headers: { 'x-cs-internal-secret': 'shared-cs-secret-123' },
        payload: {
          character_id: CHAR_ID,
          reporter_user_id: REPORTER_ID,
          operator_name: '阿离',
          note: '开场白与站内早期原创作品重合',
        },
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        success: true,
        data: {
          character_id: CHAR_ID,
          character_name: '烬雪 · 谢云澜',
          already_delisted: false,
          creator_notified: true,
          reporter_notified: true,
        },
      });

      expect(mocks.rpc).toHaveBeenCalledWith('mutate_creator_character', {
        p_user_id: CREATOR_ID,
        p_character_id: CHAR_ID,
        p_action: 'visibility',
        p_expected_revision: 4,
        p_payload: { visibility: 'private' },
      });
      expect(mocks.updateListing).toHaveBeenCalledWith(
        expect.objectContaining({ enabled: false }),
        'character_id',
        CHAR_ID
      );
      expect(mocks.clearLobbyFeaturedSnapshot).toHaveBeenCalledOnce();

      expect(mocks.insertUserNotification).toHaveBeenCalledTimes(2);
      expect(mocks.insertUserNotification.mock.calls[0]![0]).toMatchObject({
        userId: CREATOR_ID,
        category: 'system',
        title: '角色卡《烬雪 · 谢云澜》下架提醒',
      });
      expect(mocks.insertUserNotification.mock.calls[0]![0].body).toContain(
        '不影响你的账号正常使用及创作其他原创作品'
      );
      expect(mocks.insertUserNotification.mock.calls[0]![0].body).toContain(
        '开场白与站内早期原创作品重合'
      );
      expect(mocks.insertUserNotification.mock.calls[1]![0]).toMatchObject({
        userId: REPORTER_ID,
        category: 'interaction',
        title: '你举报的角色卡《烬雪 · 谢云澜》已处理',
      });
    } finally {
      await app.close();
    }
  });

  it('does not spam duplicate notifications if card was already delisted and private', async () => {
    mocks.findUnique.mockResolvedValue({
      id: CHAR_ID,
      name: '烬雪 · 谢云澜',
      is_test: false,
      listing: { enabled: false, archived_at: null },
    });
    mocks.maybeSingle.mockResolvedValue({
      data: {
        owner_user_id: CREATOR_ID,
        visibility: 'private',
        state: 'ready',
        revision: 5,
        deleted_at: null,
        draft: { name: '烬雪 · 谢云澜' },
      },
      error: null,
    });

    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/internal/cs/character-report-takedown',
        headers: { 'x-cs-internal-secret': 'shared-cs-secret-123' },
        payload: {
          character_id: CHAR_ID,
          reporter_user_id: REPORTER_ID,
          operator_name: '阿离',
        },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({
        already_delisted: true,
        creator_notified: false,
        reporter_notified: false,
      });
      expect(mocks.rpc).not.toHaveBeenCalled();
      expect(mocks.insertUserNotification).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });
});
