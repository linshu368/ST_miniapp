import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAT_IMAGE_CONFIG } from '@miniapp/shared';
import type { RequestLogger } from '../../lib/logger.js';
import { gateMessage, type ChatImageScene } from './prompts.js';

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
  previous: null,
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

  const previous = {
    tags: ['1boy', 'brown hair', 'forest'],
    rating: 'general' as const,
    seed: 77,
    edits: ['换身衣服'],
  };
  const asked = { ...scene, customText: '在海边', previous };

  it('写了要求就在上一张上改：带上画面词和之前改过的，种子沿用', async () => {
    callDeepSeekJson.mockResolvedValue(verdict({ request: ['beach'], remove: ['forest'] }));
    drawImage.mockResolvedValue(picture);
    await drawWithRetry(asked, runtime, progress(), log, 'i');
    const call = callDeepSeekJson.mock.calls[0]?.[0];
    expect(call.system).toContain('改画面专用');
    expect(call.system).toContain('"remove"');
    expect(call.user).toMatch(/1boy, brown hair, forest[\s\S]*换身衣服[\s\S]*在海边$/);
    const drawn = drawImage.mock.calls[0]?.[0];
    expect(drawn.seed).toBe(77);
    expect(drawn.assembled.prompt).toMatch(/^1boy, solo, beach, brown hair, general/);
  });

  it('没画出来再试时换一个种子', async () => {
    callDeepSeekJson.mockResolvedValue(verdict({ request: ['beach'] }));
    drawImage
      .mockResolvedValueOnce({ ok: false, detail: 'image_blocked' })
      .mockResolvedValue(picture);
    await drawWithRetry(asked, runtime, progress(), log, 'i');
    expect(drawImage.mock.calls[1]?.[0].seed).not.toBe(77);
  });

  it('不写要求：改过的照原样再画一张，没改过的从回复重新写', async () => {
    callDeepSeekJson.mockResolvedValue(written);
    drawImage.mockResolvedValue(picture);
    await drawWithRetry({ ...scene, previous }, runtime, progress(), log, 'i');
    expect(callDeepSeekJson).not.toHaveBeenCalled();
    expect(drawImage.mock.calls[0]?.[0].assembled.prompt).toContain('forest');
    expect(drawImage.mock.calls[0]?.[0].seed).not.toBe(77);
    const fresh = { ...scene, previous: { ...previous, edits: [] } };
    await drawWithRetry(fresh, runtime, progress(), log, 'i');
    expect(callDeepSeekJson.mock.calls[0]?.[0].user).toContain('【要画的回复】');
  });

  it('「改画面」提示词没发布时照普通写法画', async () => {
    callDeepSeekJson.mockResolvedValue(written);
    drawImage.mockResolvedValue(picture);
    await drawWithRetry(asked, { ...runtime, redrawPrompt: null }, progress(), log, 'i');
    const call = callDeepSeekJson.mock.calls[0]?.[0];
    expect(call.system).not.toContain('"remove"');
    expect(call.user).toMatch(/【要画的回复】[\s\S]*【玩家要求】\n在海边$/);
  });

  it('画之前的判断看得到之前改过的每一句', () => {
    expect(gateMessage(asked)).toMatch(/【玩家对画面的要求】\n换身衣服\n在海边$/);
    expect(gateMessage(scene)).toMatch(/【玩家对画面的要求】\n无$/);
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
