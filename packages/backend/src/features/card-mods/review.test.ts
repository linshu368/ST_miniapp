import { emptyCardModContent, type CardModContent } from '@miniapp/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ask, config } = vi.hoisted(() => ({ ask: vi.fn(), config: vi.fn() }));
vi.mock('../../platform/runtime-config.js', () => ({ fetchRuntimeConfigEntry: config }));
vi.mock('../generation/tasks/card-mod-review.js', () => ({ requestCardModReview: ask }));
vi.mock('../../lib/db.js', () => ({}));
vi.mock('../creator/covers.js', () => ({}));

import { reviewCardMod, reviewExcerpts } from './review.js';

function mod(system: string, change?: (draft: CardModContent) => void): CardModContent {
  const draft = emptyCardModContent();
  draft.info.title = '文风';
  draft.prompt.system_prompt = system;
  change?.(draft);
  return draft;
}
beforeEach(() => {
  ask.mockReset();
  config.mockReset().mockResolvedValue(null);
});

describe('MOD 公开前的检查', () => {
  it('运营平台关掉后不再检查', async () => {
    config.mockResolvedValue({ value: { public_review_enabled: false } });
    await expect(reviewCardMod(mod('禁止描写未成年人。'))).resolves.toBe('off');
    expect(ask).not.toHaveBeenCalled();
  });

  it.each([
    ['没发布过', null],
    ['开着', { value: { public_review_enabled: true } }],
    ['值写错了', { value: { public_review_enabled: 'false' } }],
    ['值是空的', { value: null }],
  ])('%s就照常检查', async (_, entry) => {
    config.mockResolvedValue(entry);
    ask.mockResolvedValue(false);
    await expect(reviewCardMod(mod('幼'))).rejects.toMatchObject({ code: 'CARD_MOD_BLOCKED' });
  });

  it('没碰到相关字眼直接过，不问模型', async () => {
    await expect(reviewCardMod(mod('写得慢一点，28岁以后的故事。'))).resolves.toBe('skipped');
    expect(ask).not.toHaveBeenCalled();
  });

  it('碰到了才问，世界书和文本规则里的也算；模型说行就行', async () => {
    ask.mockResolvedValue(true);
    await expect(reviewCardMod(mod('禁止描写未成年人。'))).resolves.toBe('approved');
    expect(ask.mock.calls[0]![0].excerpts.join()).toContain('禁止描写未成年人');
    await reviewCardMod(
      mod('', (draft) => {
        draft.prompt.text_rules = [
          {
            id: 'r',
            name: '称呼',
            enabled: true,
            kind: 'replace',
            target: ['ai'],
            layer: 'prompt',
            pattern: '成人',
            replacement: '14 岁',
            dialect: '',
            flags: '',
            first_only: false,
          },
        ];
      })
    );
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('模型说不行就拦下；没答上来也不放行，并且说得出是没查成', async () => {
    ask.mockResolvedValueOnce(false);
    await expect(reviewCardMod(mod('幼'))).rejects.toMatchObject({ code: 'CARD_MOD_BLOCKED' });
    ask.mockRejectedValueOnce(new Error('card_mod_review_timeout'));
    await expect(reviewCardMod(mod('幼'))).rejects.toMatchObject({
      code: 'CARD_MOD_REVIEW_UNAVAILABLE',
      cause: { message: 'card_mod_review_timeout' },
    });
  });

  it('命中很多时从头到尾均匀挑，总量封顶，最后面的也看得到', () => {
    const text = Array.from({ length: 400 }, (_, n) => `第${n}段孩子${'。'.repeat(400)}`).join('');
    const excerpts = reviewExcerpts(text);
    expect(excerpts.join('').length).toBeLessThan(9_000);
    expect(excerpts.at(-1)).toMatch(/第39\d段/);
    expect(reviewExcerpts('孩'.repeat(5_000)).join('').length).toBeLessThan(9_000);
  });
});
