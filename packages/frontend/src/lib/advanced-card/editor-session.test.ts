import {
  emptyAdvancedCardContent,
  type AdvancedCard,
  type AdvancedCardContent,
} from '@miniapp/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError } from '@/lib/api/client';
import { EditorSession, EDITOR_SAVE_DELAY_MS } from './editor-session';

const cardOf = (revision: number, content = emptyAdvancedCardContent()): AdvancedCard => ({
  id: 'c1',
  revision,
  state: 'draft',
  visibility: 'private',
  import_source: 'blank',
  content,
  image_urls: {},
  created_at: '',
  updated_at: '',
});
const titled = (title: string) => (content: AdvancedCardContent) => ({
  ...content,
  info: { ...content.info, title },
});

function setup(initial: AdvancedCard | null, autoSave = true) {
  let server = initial;
  const api = {
    create: vi.fn(async () => (server ??= cardOf(1))),
    save: vi.fn(async (_id: string, revision: number, content: AdvancedCardContent) => {
      if (revision !== server!.revision) throw new ApiClientError('已更新', 409, 'CONFLICT');
      server = cardOf(revision + 1, content);
      return server;
    }),
    fetch: vi.fn(async () => server!),
  };
  const onSaved = vi.fn();
  const session = new EditorSession<AdvancedCard>(
    'c1',
    initial,
    api,
    autoSave,
    onSaved,
    emptyAdvancedCardContent()
  );
  return { session, api, onSaved, remote: (card: AdvancedCard) => (server = card) };
}
const settle = () => vi.advanceTimersByTimeAsync(EDITOR_SAVE_DELAY_MS);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('EditorSession', () => {
  it('连续输入停手后只存一次，没改过的字段原样送回去', async () => {
    const content = emptyAdvancedCardContent();
    content.prompt.world_book = [{ name: '灯室', constant: true, futureKey: 1 } as never];
    const { session, api } = setup(cardOf(3, content));
    session.update(titled('雾'));
    session.update(titled('雾港'));
    await settle();
    expect(api.save).toHaveBeenCalledTimes(1);
    expect(api.save).toHaveBeenCalledWith('c1', 3, {
      ...content,
      info: { ...content.info, title: '雾港' },
    });
    expect(session.getState()).toMatchObject({ status: 'saved', item: { revision: 4 } });
  });

  it('新建的卡没动过就不建；第一次有内容时先建再存', async () => {
    const { session, api } = setup(null);
    await session.saveNow();
    expect(api.create).not.toHaveBeenCalled();
    session.update(titled('雾港'));
    await settle();
    expect([api.create.mock.calls.length, api.save.mock.calls.length]).toEqual([1, 1]);
    expect(session.getState().item?.revision).toBe(2);
  });

  it('保存途中继续输入：不覆盖新内容，之后再存一次', async () => {
    const { session, api } = setup(cardOf(1));
    let release = () => {};
    const original = api.save.getMockImplementation()!;
    api.save.mockImplementationOnce(async (...args) => {
      await new Promise<void>((resolve) => (release = resolve));
      return original(...args);
    });
    session.update(titled('一'));
    await settle();
    session.update(titled('二'));
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(session.getState()).toMatchObject({
      status: 'dirty',
      content: { info: { title: '二' } },
    });
    await settle();
    expect(api.save).toHaveBeenLastCalledWith('c1', 2, expect.objectContaining({}));
    expect(session.getState()).toMatchObject({ status: 'saved', item: { revision: 3 } });
  });

  it('断网时留着内容并标出来，手动存成功后恢复', async () => {
    const { session, api } = setup(cardOf(1));
    api.save.mockRejectedValueOnce(new Error('网络不通'));
    session.update(titled('雾港'));
    await settle();
    expect(session.getState()).toMatchObject({ status: 'error', error: '网络不通' });
    expect(session.dirty).toBe(true);
    expect(await session.flush()).toBe(true);
    expect(session.getState()).toMatchObject({ status: 'saved', error: '' });
  });

  it('别处改过时停下来，由作者选留哪一份', async () => {
    const other = titled('别处')(emptyAdvancedCardContent());
    const mine = setup(cardOf(1));
    mine.remote(cardOf(5, other));
    mine.session.update(titled('这里'));
    await settle();
    expect(mine.session.getState().status).toBe('conflict');
    mine.session.update(titled('这里再改'));
    await settle();
    expect(mine.api.save).toHaveBeenCalledTimes(1);
    expect(await mine.session.keepMine()).toBe(true);
    expect(mine.session.getState()).toMatchObject({
      status: 'saved',
      item: { revision: 6 },
      content: { info: { title: '这里再改' } },
    });

    const theirs = setup(cardOf(1));
    theirs.remote(cardOf(5, other));
    theirs.session.update(titled('这里'));
    await settle();
    await theirs.session.useLatest();
    expect(theirs.session.getState().content.info.title).toBe('别处');
    expect(theirs.session.dirty).toBe(false);
  });

  it('关掉自动保存后只有手动才存', async () => {
    const { session, api } = setup(cardOf(1), false);
    session.update(titled('雾港'));
    await settle();
    await session.saveNow();
    expect(api.save).not.toHaveBeenCalled();
    expect(await session.flush()).toBe(true);
    expect(api.save).toHaveBeenCalledTimes(1);
  });

  it('后台重新读到的卡只在这里没改动时换上', () => {
    const newer = cardOf(4, titled('新')(emptyAdvancedCardContent()));
    const clean = setup(cardOf(1)).session;
    clean.offer(newer);
    expect(clean.getState().content.info.title).toBe('新');
    const editing = setup(cardOf(1)).session;
    editing.update(titled('在改'));
    editing.offer(newer);
    expect(editing.getState().content.info.title).toBe('在改');
  });
});
