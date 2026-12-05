import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { retrieveRawInitData } = vi.hoisted(() => ({ retrieveRawInitData: vi.fn() }));
vi.mock('@telegram-apps/sdk-react', () => ({ retrieveRawInitData }));

describe('Telegram signed launch payload capture', () => {
  beforeEach(() => {
    vi.resetModules();
    retrieveRawInitData.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());
  it.each(['host', 'hash', 'query'])(
    'retains exact %s payload after URL cleanup',
    async (source) => {
      const raw = 'user=%7B%22id%22%3A123%7D&auth_date=1&hash=synthetic';
      const location = {
        hash: source === 'hash' ? `#tgWebAppData=${encodeURIComponent(raw)}` : '',
        search: source === 'query' ? `?tgWebAppData=${encodeURIComponent(raw)}` : '',
      };
      vi.stubGlobal('window', {
        location,
        Telegram: source === 'host' ? { WebApp: { initData: raw } } : undefined,
      });
      retrieveRawInitData.mockImplementation(() => {
        throw new Error('SDK unavailable');
      });
      const { getRawInitData } = await import('./auth');
      expect(getRawInitData()).toBe(raw);
      location.hash = '';
      location.search = '';
      expect(getRawInitData()).toBe(raw);
    }
  );
  it('does not manufacture identity from an unsigned user object', async () => {
    vi.stubGlobal('window', {
      location: { hash: '', search: '' },
      Telegram: { WebApp: { initDataUnsafe: { user: { id: 123 } } } },
    });
    const { getRawInitData } = await import('./auth');
    expect(getRawInitData()).toBeUndefined();
  });

  it('recovers initData from tab sessionStorage after Telegram WebView reload', async () => {
    const raw = 'user=%7B%22id%22%3A456%7D&auth_date=2&hash=synthetic';
    const store = new Map<string, string>();
    const sessionStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    vi.stubGlobal('window', {
      location: { hash: `#tgWebAppData=${encodeURIComponent(raw)}`, search: '' },
      sessionStorage,
    });
    const first = await import('./auth');
    expect(first.getRawInitData()).toBe(raw);

    // 模拟 WebView 重载已剥离 hash 的子页，模块内存缓存清空但同 tab sessionStorage 仍在。
    vi.resetModules();
    vi.stubGlobal('window', {
      location: { hash: '', search: '' },
      sessionStorage,
    });
    const reloaded = await import('./auth');
    expect(reloaded.getRawInitData()).toBe(raw);
  });

  it('never reads Telegram sessionStorage on the standalone web surface', async () => {
    const prev = process.env.NEXT_PUBLIC_APP_SURFACE;
    process.env.NEXT_PUBLIC_APP_SURFACE = 'web';
    try {
      const store = new Map<string, string>([
        ['st_tg_raw_init_data', 'user=%7B%22id%22%3A789%7D&auth_date=3&hash=stale'],
      ]);
      vi.stubGlobal('window', {
        location: { hash: '', search: '' },
        sessionStorage: {
          getItem: (k: string) => store.get(k) ?? null,
          setItem: (k: string, v: string) => void store.set(k, v),
        },
      });
      const { getRawInitData } = await import('./auth');
      expect(getRawInitData()).toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.NEXT_PUBLIC_APP_SURFACE;
      else process.env.NEXT_PUBLIC_APP_SURFACE = prev;
    }
  });
});
