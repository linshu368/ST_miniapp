import Fastify from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const REPORTER_ID = '00000000-0000-4000-8000-000000000099';
const AUTHOR_ID = '00000000-0000-4000-8000-000000000077';
const CHAR_ID = '00000000-0000-4000-8000-000000000011';
const REPORT_ID = '00000000-0000-4000-8000-0000000000c1';
const TINY_B64 = Buffer.from('fake-png-image-bytes-123456').toString('base64');

const mocks = vi.hoisted(() => ({
  callCsService: vi.fn(),
  canUseCharacter: vi.fn(),
  findUnique: vi.fn(),
  queryRaw: vi.fn(),
  info: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../lib/cs-service.js', () => ({
  CS_SERVICE_IMAGE_TIMEOUT_MS: 20_000,
  callCsService: mocks.callCsService,
}));

vi.mock('../features/creator/access.js', () => ({
  canUseCharacter: mocks.canUseCharacter,
}));

vi.mock('../lib/db.js', () => ({
  prisma: {
    character: { findUnique: mocks.findUnique },
    $queryRaw: mocks.queryRaw,
  },
}));

vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: vi.fn(async () => ({ id: REPORTER_ID })),
}));

vi.mock('../lib/logger.js', () => ({
  requestLogger: () => ({
    biz: { info: mocks.info },
    sys: { error: mocks.error },
  }),
}));

async function buildTestApp() {
  const { default: characterReportRoutes } = await import('./character-report.js');
  const app = Fastify({ logger: false });
  await app.register(characterReportRoutes);
  await app.ready();
  return app;
}

describe('POST /api/characters/:id/report', () => {
  beforeEach(async () => {
    vi.stubEnv('DEV_AUTH_BYPASS', '1');
    const { resetCharacterReportRateLimitForTest } = await import('./character-report.js');
    resetCharacterReportRateLimitForTest();
    mocks.callCsService.mockReset();
    mocks.canUseCharacter.mockReset();
    mocks.findUnique.mockReset();
    mocks.queryRaw.mockReset();
    mocks.info.mockReset();
    mocks.error.mockReset();

    mocks.canUseCharacter.mockResolvedValue(true);
    mocks.findUnique.mockResolvedValue({
      id: CHAR_ID,
      name: '烬雪 · 谢云澜',
      creator: '夜雨搬运号',
      created_at: new Date('2026-12-10T14:41:08Z'),
      listing: { last_listed_at: new Date('2026-12-10T14:43:15Z') },
    });
    mocks.queryRaw.mockResolvedValue([
      {
        owner_user_id: AUTHOR_ID,
        created_at: new Date('2026-12-10T14:41:08Z'),
        display_name: '夜雨搬运号',
        tg_first_name: null,
      },
    ]);
    mocks.callCsService.mockResolvedValue({
      status: 201,
      payload: { success: true, data: {} },
    });
  });

  it('enriches card metadata, sends direct_assign=ops with up to 3 screenshots, and deduplicates retries', async () => {
    const app = await buildTestApp();
    try {
      const payload = {
        report_id: REPORT_ID,
        reason: 'plagiarism',
        detail: '照搬了我 11 月发布的原卡开场白前三段和状态栏字段，请核对建卡时间。',
        images: [{ data_base64: TINY_B64 }, { data_base64: TINY_B64 }],
      };
      const res = await app.inject({
        method: 'POST',
        url: `/api/characters/${CHAR_ID}/report`,
        payload,
      });

      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ success: true, data: { reported: true } });
      expect(mocks.callCsService).toHaveBeenCalledTimes(2);

      const firstCall = mocks.callCsService.mock.calls[0]!;
      expect(firstCall[0]).toBe('POST');
      expect(firstCall[1]).toBe(`/internal/app/users/${REPORTER_ID}/messages`);
      expect(firstCall[2]).toMatchObject({
        client_msg_id: REPORT_ID,
        image: { data_base64: TINY_B64 },
        direct_assign: {
          role: 'ops',
          reason: '【角色卡举报】抄袭 / 搬运：烬雪 · 谢云澜',
        },
      });
      expect(firstCall[2].body).toContain('【角色卡举报 · 抄袭 / 搬运】');
      expect(firstCall[2].body).toContain(`角色卡 ID：${CHAR_ID}`);
      expect(firstCall[2].body).toContain(`夜雨搬运号（作者ID: ${AUTHOR_ID}）`);
      expect(firstCall[2].body).toContain('2026-12-10 22:41:08 (UTC+8)');
      expect(firstCall[2].body).toContain('照搬了我 11 月发布的原卡开场白前三段');

      const secondCall = mocks.callCsService.mock.calls[1]!;
      expect(secondCall[2].client_msg_id).not.toBe(REPORT_ID);
      expect(secondCall[2].body).toContain('补充截图 2/2');
      expect(secondCall[2].direct_assign).toEqual({
        role: 'ops',
        reason: '【角色卡举报】抄袭 / 搬运：烬雪 · 谢云澜',
      });

      // Retry with same report_id is idempotent and does not hit CS again
      const retry = await app.inject({
        method: 'POST',
        url: `/api/characters/${CHAR_ID}/report`,
        payload,
      });
      expect(retry.statusCode).toBe(200);
      expect(mocks.callCsService).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });

  it('rejects self-reporting own character card', async () => {
    mocks.queryRaw.mockResolvedValue([
      {
        owner_user_id: REPORTER_ID,
        created_at: new Date('2026-12-10T14:41:08Z'),
        display_name: '我自己',
        tg_first_name: null,
      },
    ]);
    const app = await buildTestApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: `/api/characters/${CHAR_ID}/report`,
        payload: {
          report_id: REPORT_ID,
          reason: 'plagiarism',
          detail: '测试举报自己的卡应该被拦截',
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.message).toContain('不能举报自己创作的角色卡');
      expect(mocks.callCsService).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('enforces hourly rate limit across distinct reports and preserves quota on upstream failure', async () => {
    const app = await buildTestApp();
    try {
      mocks.callCsService.mockRejectedValueOnce(new Error('cs timeout'));
      const failed = await app.inject({
        method: 'POST',
        url: `/api/characters/${CHAR_ID}/report`,
        payload: {
          report_id: '00000000-0000-4000-8000-0000000000f0',
          reason: 'other',
          detail: '第一次网络超时不应消耗限频额度',
        },
      });
      expect(failed.statusCode).toBe(503);

      mocks.callCsService.mockResolvedValue({ status: 201, payload: { success: true } });
      for (let i = 1; i <= 5; i++) {
        const okRes = await app.inject({
          method: 'POST',
          url: `/api/characters/${CHAR_ID}/report`,
          payload: {
            report_id: `00000000-0000-4000-8000-0000000000a${i}`,
            reason: 'plagiarism',
            detail: `第 ${i} 条有效举报说明内容`,
          },
        });
        expect(okRes.statusCode).toBe(200);
      }

      const limited = await app.inject({
        method: 'POST',
        url: `/api/characters/${CHAR_ID}/report`,
        payload: {
          report_id: '00000000-0000-4000-8000-0000000000b9',
          reason: 'plagiarism',
          detail: '第 6 条举报应当触发每小时上限',
        },
      });
      expect(limited.statusCode).toBe(429);
    } finally {
      await app.close();
    }
  });
});
