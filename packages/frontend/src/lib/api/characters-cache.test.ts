import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { CharacterSummary, GetCharacterByIdData } from '@miniapp/shared';

const viewer = vi.hoisted(() => ({ id: 101 }));
vi.mock('@/lib/telegram/auth', () => ({ getRawInitData: () => '' }));
vi.mock('@/lib/telegram/user', () => ({ parseTelegramUser: () => ({ id: viewer.id }) }));
vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./client')>()),
  apiClient: vi.fn(),
}));
import { apiClient } from './client';
import { useCharacterQuery } from './characters';
import { useSessionCharacter } from '@/components/conversations/use-session-character';

const card: CharacterSummary = {
  id: '10000000-0000-4000-8000-000000000001',
  name: 'Fixture',
  description: '',
  avatar_url: '',
  personality_tags: [],
  author_name: 'Fixture',
  is_featured: false,
};
let client: QueryClient;
let storage: Map<string, string>;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  viewer.id = 101;
  storage = new Map();
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
    },
  });
  vi.mocked(apiClient).mockReset();
});
afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
function render(probe: () => null) {
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(probe)));
}
describe('detail memory cache isolation', () => {
  it('uses cached summaries for current rows but never for a session-bound version', () => {
    const session = {
      id: 'session-a',
      character_id: card.id,
      title: null,
      last_message_at: null,
      last_message_preview: null,
      message_count: 1,
      pinned_at: null,
      created_at: '',
      updated_at: '',
    };
    const lookup = {
      status: 'ready' as const,
      byId: new Map([[card.id, card]]),
      canFetchDetails: false,
    };
    let value: ReturnType<typeof useSessionCharacter>;
    render(() => {
      value = useSessionCharacter(session, lookup);
      return null;
    });
    expect(value!).toEqual(card);
    render(() => {
      value = useSessionCharacter({ ...session, character_version_id: 'version-a' }, lookup);
      return null;
    });
    expect(value!).toBeUndefined();
    expect(apiClient).not.toHaveBeenCalled();
  });
  it('retains session/user keys, normal priority and a 60s row TTL without persistence', async () => {
    vi.useFakeTimers();
    const detail: GetCharacterByIdData = {
      character: { ...card, greeting: 'Version', creator_notes: '' },
    };
    vi.mocked(apiClient).mockResolvedValue(detail);
    let read!: () => Promise<unknown>;
    let isStale = true;
    let value: GetCharacterByIdData | undefined;
    function Probe({ session = 'session-a' }: { session?: string } = {}) {
      const query = useCharacterQuery(card.id, {
        sessionId: session,
        queuePriority: 'normal',
        staleTime: 60000,
      });
      read = () => query.refetch();
      isStale = query.isStale;
      value = query.data;
      return null;
    }
    render(Probe);
    await read();
    render(Probe);
    expect(value).toEqual(detail);
    expect(isStale).toBe(false);
    expect(apiClient).toHaveBeenLastCalledWith(
      expect.stringContaining('session_id=session-a'),
      expect.objectContaining({ queuePriority: 'normal', signal: expect.any(AbortSignal) })
    );
    vi.advanceTimersByTime(59999);
    render(Probe);
    expect(isStale).toBe(false);
    vi.advanceTimersByTime(2);
    render(Probe);
    expect(isStale).toBe(true);
    viewer.id = 202;
    render(Probe);
    expect(value).toBeUndefined();
    viewer.id = 101;
    render(() => Probe({ session: 'session-b' }));
    expect(value).toBeUndefined();
    expect(storage.size).toBe(0);
  });
});
