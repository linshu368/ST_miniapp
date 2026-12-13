import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), token: 'test-token' }));
vi.mock('../../platform/observability/fetch.js', () => ({ clientFetch: () => mocks.fetch }));
vi.mock('../../platform/config.js', () => ({
  config: {
    get telegramBotToken() {
      return mocks.token;
    },
  },
}));

const { readTelegramBio } = await import('./telegram-bio.js');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  mocks.fetch.mockReset();
  mocks.token = 'test-token';
});

describe('readTelegramBio', () => {
  it('读到简介', async () => {
    mocks.fetch.mockResolvedValue(json(200, { ok: true, result: { bio: 'hi' } }));
    await expect(readTelegramBio('1001')).resolves.toEqual({ kind: 'ok', bio: 'hi' });
    expect(String(mocks.fetch.mock.calls[0]?.[0])).toContain('getChat?chat_id=1001');
  });

  it('没写简介当空串', async () => {
    mocks.fetch.mockResolvedValue(json(200, { ok: true, result: {} }));
    await expect(readTelegramBio('1001')).resolves.toEqual({ kind: 'ok', bio: '' });
  });

  it('400 chat not found → unreadable', async () => {
    mocks.fetch.mockResolvedValue(
      json(400, { ok: false, description: 'Bad Request: chat not found' })
    );
    await expect(readTelegramBio('1001')).resolves.toEqual({ kind: 'unreadable' });
  });

  it('5xx / 429 / 超时 → unknown', async () => {
    mocks.fetch.mockResolvedValueOnce(json(502, {}));
    await expect(readTelegramBio('1001')).resolves.toMatchObject({
      kind: 'unknown',
      reason: 'http_502',
    });
    mocks.fetch.mockResolvedValueOnce(json(429, {}));
    await expect(readTelegramBio('1001')).resolves.toMatchObject({
      kind: 'unknown',
      reason: 'http_429',
    });
    mocks.fetch.mockRejectedValueOnce(new DOMException('timeout', 'TimeoutError'));
    await expect(readTelegramBio('1001')).resolves.toMatchObject({
      kind: 'unknown',
      reason: 'network',
    });
  });

  it('没配 bot token 不外呼', async () => {
    mocks.token = '';
    await expect(readTelegramBio('1001')).resolves.toMatchObject({
      kind: 'unknown',
      reason: 'no_bot_token',
    });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
