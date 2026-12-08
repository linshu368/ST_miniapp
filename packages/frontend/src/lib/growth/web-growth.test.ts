import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindWebUserAttribution,
  captureAndCleanCampaignParams,
  DEFAULT_WEB_GUEST_POLICY,
  getEffectiveGuestTurnLimit,
  initWebGrowth,
  resetWebGrowthForTest,
  resolveGrowthOrigin,
  trackWebFunnel,
  useWebGrowthPolicy,
} from './web-growth';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
}

describe('web-growth bridge', () => {
  const originalSurface = process.env.NEXT_PUBLIC_APP_SURFACE;
  const originalGrowthUrl = process.env.NEXT_PUBLIC_GROWTH_URL;
  let replaceStateSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetWebGrowthForTest();
    vi.restoreAllMocks();
    replaceStateSpy = vi.fn();
    vi.stubGlobal('localStorage', createMemoryStorage());
    vi.stubGlobal('sessionStorage', createMemoryStorage());
    vi.stubGlobal('document', { cookie: '' });
    vi.stubGlobal('window', {
      location: {
        href: 'https://stmini.new.tg/?ch=x_kol_01&sub=vid_2&keep=1',
        hostname: 'stmini.new.tg',
        pathname: '/',
        search: '?ch=x_kol_01&sub=vid_2&keep=1',
        hash: '',
      },
      history: {
        state: null,
        replaceState: replaceStateSpy,
      },
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    process.env.NEXT_PUBLIC_APP_SURFACE = originalSurface;
    if (originalGrowthUrl === undefined) delete process.env.NEXT_PUBLIC_GROWTH_URL;
    else process.env.NEXT_PUBLIC_GROWTH_URL = originalGrowthUrl;
  });

  it('stays completely inert on Telegram MiniApp surface', () => {
    process.env.NEXT_PUBLIC_APP_SURFACE = 'telegram';
    process.env.NEXT_PUBLIC_GROWTH_URL = 'https://go.stmini.new.tg';
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    expect(resolveGrowthOrigin()).toBeNull();
    expect(getEffectiveGuestTurnLimit(5)).toBe(5);
    initWebGrowth();
    trackWebFunnel('character_view');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('auto-resolves same-origin /growth-api on stmini.new.tg when env var is unset', () => {
    process.env.NEXT_PUBLIC_APP_SURFACE = 'web';
    delete process.env.NEXT_PUBLIC_GROWTH_URL;
    expect(resolveGrowthOrigin()).toBe('/growth-api');
  });

  it('captures campaign query params and cleans URL bar before redirect', () => {
    process.env.NEXT_PUBLIC_APP_SURFACE = 'web';

    const captured = captureAndCleanCampaignParams();
    expect(captured).toEqual({ sourceId: 'x_kol_01', subId: 'vid_2' });
    expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/?keep=1');
    expect(localStorage.getItem('st_growth_src')).toBe('x_kol_01');
    expect(localStorage.getItem('st_growth_sub')).toBe('vid_2');
  });

  it('applies tighter guest turn limit from active experiment policy', () => {
    process.env.NEXT_PUBLIC_APP_SURFACE = 'web';
    useWebGrowthPolicy.setState({
      policy: {
        ...DEFAULT_WEB_GUEST_POLICY,
        guest_chat_enabled: true,
        guest_chat_turn_limit: 3,
      },
    });
    expect(getEffectiveGuestTurnLimit(5)).toBe(3);

    useWebGrowthPolicy.setState({
      policy: {
        ...DEFAULT_WEB_GUEST_POLICY,
        guest_chat_enabled: false,
        guest_chat_turn_limit: 5,
      },
    });
    expect(getEffectiveGuestTurnLimit(5)).toBe(0);
  });

  it('posts attribution bind payload with visitor_id, source_id, and active experiments', async () => {
    process.env.NEXT_PUBLIC_APP_SURFACE = 'web';
    process.env.NEXT_PUBLIC_GROWTH_URL = 'https://go.stmini.new.tg';
    useWebGrowthPolicy.setState({
      visitor_id: '11111111-2222-4333-8444-555555555555',
      source_id: 'x_kol_01',
      sub_id: 'video_1',
      experiments: { exp_turns: 'treatment_3' },
    });

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 }));

    await bindWebUserAttribution('99999999-8888-4777-8666-555555555555', 'registered');

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://go.stmini.new.tg/api/attribution/bind',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        keepalive: true,
      })
    );
    const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
    expect(body).toMatchObject({
      user_id: '99999999-8888-4777-8666-555555555555',
      visitor_id: '11111111-2222-4333-8444-555555555555',
      source_id: 'x_kol_01',
      sub_id: 'video_1',
      stage: 'registered',
      experiments: { exp_turns: 'treatment_3' },
    });
  });
});
