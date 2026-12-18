import type { FastifyBaseLogger } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  parseModerationVerdict,
  SHARE_MODERATION_MODEL,
} from '../generation/tasks/image-plaza-share-moderation.js';
import { ImagePlazaShareModerationError, moderateImagePlazaShare } from './moderation.js';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
}));

vi.mock('../generation/tasks/image-plaza-share-moderation.js', async (original) => ({
  ...(await original<typeof import('../generation/tasks/image-plaza-share-moderation.js')>()),
  requestImagePlazaShareModeration: mocks.request,
}));

function fakeLog() {
  return {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  } as unknown as FastifyBaseLogger;
}

describe('parseModerationVerdict', () => {
  it('parses approved mainstream NSFW verdict', () => {
    expect(parseModerationVerdict('{"approved": true, "reason_code": "ok"}')).toEqual({
      approved: true,
      reasonCode: 'ok',
      model: SHARE_MODERATION_MODEL,
    });
  });

  it('strips markdown json fence and parses rejection reason', () => {
    expect(
      parseModerationVerdict('```json\n{"approved": false, "reason_code": "underage"}\n```')
    ).toEqual({
      approved: false,
      reasonCode: 'underage',
      model: SHARE_MODERATION_MODEL,
    });
  });

  it('rejects malformed verdict payload', () => {
    expect(() => parseModerationVerdict('not json')).toThrow(
      'image_plaza_moderation_invalid_verdict'
    );
  });
});

describe('moderateImagePlazaShare', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('returns verdict when approved', async () => {
    mocks.request.mockResolvedValueOnce({
      approved: true,
      reasonCode: 'ok',
      model: SHARE_MODERATION_MODEL,
    });
    const log = fakeLog();
    const verdict = await moderateImagePlazaShare({
      prompt: 'aesthetic anime girl portrait, lingerie',
      title: '测试作品',
      mediaType: 'image',
      log,
    });
    expect(verdict.approved).toBe(true);
    expect(log.info).toHaveBeenCalledOnce();
  });

  it('throws rejected error when moderation rejects content', async () => {
    mocks.request.mockResolvedValueOnce({
      approved: false,
      reasonCode: 'unappealing_aesthetic',
      model: SHARE_MODERATION_MODEL,
    });
    const log = fakeLog();
    await expect(
      moderateImagePlazaShare({
        prompt: 'rejected prompt',
        mediaType: 'image',
        log,
      })
    ).rejects.toMatchObject({
      code: 'image_plaza_share_rejected',
      reasonCode: 'unappealing_aesthetic',
    });
  });

  it('fails closed with unavailable error on upstream timeout', async () => {
    mocks.request.mockRejectedValueOnce(new Error('image_plaza_moderation_timeout'));
    const log = fakeLog();
    const err = await moderateImagePlazaShare({
      prompt: 'portrait',
      mediaType: 'video',
      log,
    }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ImagePlazaShareModerationError);
    expect((err as ImagePlazaShareModerationError).code).toBe(
      'image_plaza_share_moderation_unavailable'
    );
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
