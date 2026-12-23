import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatImageRow } from '../../infrastructure/repositories/ChatReplyImageRepository.js';

const signChatImages = vi.hoisted(() => vi.fn());
vi.mock('./storage.js', () => ({ signChatImages }));

const { toReplyImages, toReplyImageStates } = await import('./state.js');

const row = (id: string, value: Partial<ChatImageRow>): ChatImageRow => ({
  id,
  message_id: 'm1',
  status: 'pending',
  storage_path: null,
  width: null,
  height: null,
  error_code: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  shown_at: null,
  ...value,
});
const ready = (id: string, value: Partial<ChatImageRow> = {}) =>
  row(id, { status: 'ready', storage_path: `u/${id}.png`, width: 960, height: 1280, ...value });
const charge = (id: string, value: object) => [
  id,
  { id, billing_mode: 'paid', charged_credits: '30.0', free_trial_ordinal: null, ...value },
];
const readCharges = vi.fn();

beforeEach(() => {
  signChatImages.mockReset();
  signChatImages.mockImplementation(
    async (paths: string[]) => new Map(paths.map((p) => [p, `https://x/${p}`]))
  );
  readCharges.mockReset();
  readCharges.mockResolvedValue(new Map());
});

describe('toReplyImageStates', () => {
  it('重画期间和重画失败后，旧图都还在', async () => {
    const [drawing] = await toReplyImageStates([ready('a'), row('b', {})], { readCharges });
    expect(drawing).toMatchObject({ pending: true, error_code: null, image: { id: 'a' } });
    const [failed] = await toReplyImageStates(
      [ready('a'), row('b', { status: 'failed', error_code: 'chat_image_refused' })],
      { readCharges }
    );
    expect(failed).toMatchObject({
      pending: false,
      error_code: 'chat_image_refused',
      image: { id: 'a' },
    });
  });

  it('显示最新一张，扣费说明取那一张自己的', async () => {
    readCharges.mockResolvedValue(new Map([charge('b', {})] as never));
    const [state] = await toReplyImageStates([ready('a'), ready('b')], { readCharges });
    expect(state?.image).toMatchObject({
      id: 'b',
      url: 'https://x/u/b.png',
      billing_mode: 'paid',
      price_label: '30 星尘',
    });
    expect(readCharges).toHaveBeenCalledWith(['b']);
  });

  it('玩家选了旧图就显示旧图；之后又画了新的，显示新的', async () => {
    const at = (minute: number) => new Date(Date.UTC(2026, 11, 23, 4, minute)).toISOString();
    const rows = [
      ready('a', { updated_at: at(1), shown_at: at(5) }),
      ready('b', { updated_at: at(2) }),
    ];
    const [chosen] = await toReplyImageStates(rows, { readCharges });
    expect(chosen).toMatchObject({ image: { id: 'a' }, drawn_count: 2 });
    const [redrawn] = await toReplyImageStates([...rows, ready('c', { updated_at: at(6) })], {
      readCharges,
    });
    expect(redrawn).toMatchObject({ image: { id: 'c' }, drawn_count: 3 });
  });

  it('全部图按先后给，没画好的和签不出地址的不在里面', async () => {
    signChatImages.mockResolvedValue(
      new Map([
        ['u/a.png', 'https://x/a'],
        ['u/c.png', 'https://x/c'],
      ])
    );
    const images = await toReplyImages(
      [ready('a'), row('x', { status: 'failed' }), ready('b'), ready('c'), row('d', {})],
      { readCharges }
    );
    expect(images.map((image) => image.id)).toEqual(['a', 'c']);
  });

  it('免费的带第几次，不带价格', async () => {
    readCharges.mockResolvedValue(
      new Map([
        charge('a', { billing_mode: 'free_trial', free_trial_ordinal: 2, charged_credits: 0 }),
      ] as never)
    );
    const [state] = await toReplyImageStates([ready('a')], { readCharges });
    expect(state?.image).toMatchObject({
      billing_mode: 'free_trial',
      free_trial_ordinal: 2,
      price_label: '',
    });
  });

  it('超过时限还在画的当作丢了，前端不会一直转', async () => {
    const created_at = new Date(Date.now() - 261_000).toISOString();
    const [state] = await toReplyImageStates([row('a', { created_at })], { readCharges });
    expect(state).toMatchObject({ pending: false, error_code: 'chat_image_stalled', image: null });
    expect(readCharges).not.toHaveBeenCalled();
  });

  it('某张签不出地址时只是先不显示', async () => {
    signChatImages.mockResolvedValue(new Map());
    const [state] = await toReplyImageStates([ready('a')], { readCharges });
    expect(state).toMatchObject({ image: null, pending: false, error_code: null });
  });
});
