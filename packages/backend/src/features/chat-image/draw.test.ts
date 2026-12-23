import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_IMAGE_CONFIG } from '@miniapp/shared';
import type { RequestLogger } from '../../lib/logger.js';
import type { ChatImageScene } from './prompts.js';

const callDeepSeekJson = vi.hoisted(() => vi.fn());
const drawImage = vi.hoisted(() => vi.fn());
vi.mock('./deepseek.js', () => ({ callDeepSeekJson }));
vi.mock('./venice.js', () => ({ drawImage }));

const { drawWithRetry, runGate } = await import('./draw.js');

const log = { biz: { info: vi.fn(), warn: vi.fn() } } as unknown as RequestLogger;
const runtime = {
  config: { ...DEFAULT_CHAT_IMAGE_CONFIG, enabled: true },
  gatePrompt: '判断',
  writerPrompt: '写词',
  redrawPrompt: '改画面专用',
  versions: { config: 1, gate: 1, writer: 1, redraw: 1 },
};
const scene: ChatImageScene = {
  characterName: '林间旅人',
  card: '三十岁的旅行画家',
  presets: '',
  opening: '',
  notes: '',
  persona: '',
  history: [],
  user: '走吧',
  reply: '旅人合上地图。',
  customText: null,
};
const verdict = (value: unknown) => ({ ok: true, value });
const written = verdict({ people: ['1boy'], moment: '合上地图', scene: ['forest'] });
const picture = { ok: true, bytes: Buffer.from('x') };

beforeEach(() => {
  callDeepSeekJson.mockReset();
  drawImage.mockReset();
});

describe('runGate', () => {
  it('只有明确 minor=false 才放行', async () => {
    callDeepSeekJson.mockResolvedValueOnce(verdict({ minor: false }));
    await expect(runGate(scene, runtime, log, 'i')).resolves.toBeUndefined();
    expect(callDeepSeekJson).toHaveBeenCalledTimes(1);
  });

  it('判为涉及未成年就停，不再问第二次', async () => {
    callDeepSeekJson.mockResolvedValue(verdict({ minor: true }));
    await expect(runGate(scene, runtime, log, 'i')).rejects.toMatchObject({
      code: 'chat_image_refused',
    });
    expect(callDeepSeekJson).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['超时', { ok: false, detail: 'text_timeout' }],
    ['缺字段', verdict({})],
    ['字符串 false', verdict({ minor: 'false' })],
    ['空结果', verdict(null)],
  ])('%s 不算通过：再问一次，还不行就不画', async (_name, result) => {
    callDeepSeekJson.mockResolvedValue(result);
    await expect(runGate(scene, runtime, log, 'i')).rejects.toMatchObject({
      code: 'chat_image_gate_failed',
    });
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
  });
});

describe('drawWithRetry', () => {
  const progress = () => ({ attempts: 0, promptSnapshot: null });

  it('写了画面要求才用「改画面」提示词；没发布这份时照普通写法画', async () => {
    callDeepSeekJson.mockResolvedValue(written);
    drawImage.mockResolvedValue(picture);
    const asked = { ...scene, customText: '在海边' };
    await drawWithRetry(scene, runtime, progress(), log, 'i');
    await drawWithRetry(asked, runtime, progress(), log, 'i');
    await drawWithRetry(asked, { ...runtime, redrawPrompt: null }, progress(), log, 'i');
    const [plain, redraw, unpublished] = callDeepSeekJson.mock.calls.map(([call]) => call);
    expect(plain.system).not.toContain('改画面专用');
    expect(plain.user).toContain('【要画的回复】');
    expect(redraw.system).toContain('改画面专用');
    expect(redraw.system).toContain('"request"');
    expect(redraw.user).toMatch(/【原来那一幕】[\s\S]*【玩家看过图，要你改成】\n在海边$/);
    expect(unpublished.system).not.toContain('"request"');
    expect(unpublished.user).toMatch(/【要画的回复】[\s\S]*【玩家要求】\n在海边$/);
  });

  it('第一次被拦就重新写词再画，成功后不再继续', async () => {
    callDeepSeekJson.mockResolvedValue(written);
    drawImage
      .mockResolvedValueOnce({ ok: false, detail: 'image_blocked' })
      .mockResolvedValue(picture);
    const state = progress();
    await expect(drawWithRetry(scene, runtime, state, log, 'i')).resolves.toMatchObject({
      image: { ok: true },
    });
    expect(state.attempts).toBe(2);
    expect(callDeepSeekJson).toHaveBeenCalledTimes(2);
    expect(drawImage).toHaveBeenCalledTimes(2);
  });

  it('两次都不行就停在第二次，写词失败也算一次', async () => {
    callDeepSeekJson
      .mockResolvedValueOnce({ ok: false, detail: 'text_timeout' })
      .mockResolvedValue(written);
    drawImage.mockResolvedValue({ ok: false, detail: 'image_timeout' });
    const state = progress();
    await expect(drawWithRetry(scene, runtime, state, log, 'i')).rejects.toMatchObject({
      code: 'chat_image_not_drawn',
      detail: 'image_timeout',
    });
    expect(state.attempts).toBe(2);
    expect(drawImage).toHaveBeenCalledTimes(1);
  });
});
