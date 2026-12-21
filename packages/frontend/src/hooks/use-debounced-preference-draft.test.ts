// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { characterPersonaKeys } from '@/lib/api/character-persona';
import { customReplyStyleKeys } from '@/lib/api/custom-reply-styles';
import { generationConfigKeys } from '@/lib/api/generation-config';
import { modelCatalogKeys } from '@/lib/api/models';
import { hasPendingChatPreferences, useChatPreferenceGuard } from './use-chat-preference-guard';
import {
  PREFERENCE_TRANSIENT_RETRY_MS,
  useCoalescedKeyedSave,
} from './use-coalesced-preference-save';
import {
  PREFERENCE_AUTOSAVE_DEBOUNCE_MS,
  PREFERENCE_RETRY_DELAY_MS,
  useDebouncedPreferenceDraft,
} from './use-debounced-preference-draft';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const activeRoots: Array<{ root: Root; container: HTMLDivElement }> = [];

function mountHook<T, P = undefined>(
  callback: (props: P) => T,
  options?: { initialProps?: P; wrapper?: (props: { children: ReactNode }) => React.ReactElement }
) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  activeRoots.push({ root, container });
  const result = { current: undefined as unknown as T };
  let currentProps = options?.initialProps as P;

  function Probe({ hookProps }: { hookProps: P }) {
    result.current = callback(hookProps);
    return null;
  }

  const renderWith = (nextProps: P) => {
    const tree = React.createElement(Probe, { hookProps: nextProps });
    const wrapped = options?.wrapper ? options.wrapper({ children: tree }) : tree;
    act(() => {
      root.render(wrapped);
    });
  };

  renderWith(currentProps);

  return {
    result,
    rerender(nextProps: P) {
      currentProps = nextProps;
      renderWith(currentProps);
    },
    unmount() {
      const idx = activeRoots.findIndex((item) => item.root === root);
      if (idx >= 0) activeRoots.splice(idx, 1);
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe('non-blocking preference persistence & coalescing', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    while (activeRoots.length > 0) {
      const entry = activeRoots.pop()!;
      act(() => {
        entry.root.unmount();
      });
      entry.container.remove();
    }
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('debounces rapid typing into a single save after user pauses', async () => {
    const onSave = vi.fn<(value: string) => Promise<boolean>>().mockResolvedValue(true);
    const { result } = mountHook(() =>
      useDebouncedPreferenceDraft({
        serverValue: '',
        normalize: (raw) => raw.trim(),
        onSave,
      })
    );

    act(() => {
      result.current.onChange('保持');
    });
    act(() => {
      vi.advanceTimersByTime(600);
      result.current.onChange('保持克制，少用修辞  ');
    });
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(PREFERENCE_AUTOSAVE_DEBOUNCE_MS);
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('保持克制，少用修辞');
    expect(result.current.dirty).toBe(false);
    expect(result.current.saved).toBe(true);
  });

  it('holds auto-save during IME composition and schedules after compositionEnd', async () => {
    const onSave = vi.fn<(value: string) => Promise<boolean>>().mockResolvedValue(true);
    const { result } = mountHook(() =>
      useDebouncedPreferenceDraft({
        serverValue: '',
        onSave,
      })
    );

    act(() => {
      result.current.onCompositionStart();
      result.current.onChange('baochi');
    });
    await act(async () => {
      vi.advanceTimersByTime(PREFERENCE_AUTOSAVE_DEBOUNCE_MS * 2);
    });
    expect(onSave).not.toHaveBeenCalled();

    act(() => {
      result.current.onChange('保持克制');
      result.current.onCompositionEnd();
    });
    await act(async () => {
      vi.advanceTimersByTime(PREFERENCE_AUTOSAVE_DEBOUNCE_MS);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('保持克制');
  });

  it('flushes unsaved draft immediately on unmount without onBlur', () => {
    const onSave = vi.fn<(value: string) => Promise<boolean>>().mockResolvedValue(true);
    const { result, unmount } = mountHook(() =>
      useDebouncedPreferenceDraft({
        serverValue: '',
        normalize: (raw) => raw.trim(),
        onSave,
      })
    );

    act(() => {
      result.current.onChange('古风克制叙事');
    });
    expect(onSave).not.toHaveBeenCalled();

    unmount();

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith('古风克制叙事');
  });

  it('preserves draft on transient failure and automatically self-heals via background retry', async () => {
    const onSave = vi
      .fn<(value: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { result, rerender } = mountHook(
      ({ serverValue }: { serverValue: string }) =>
        useDebouncedPreferenceDraft({
          serverValue,
          normalize: (raw) => raw.replace(/\s+/g, ' ').trim(),
          normalizeDisplayOnBlur: true,
          onSave,
        }),
      { initialProps: { serverValue: '' } }
    );

    act(() => {
      result.current.onChange('  阿  轩 ');
    });
    expect(result.current.value).toBe('  阿  轩 ');

    await act(async () => {
      result.current.onBlur();
    });

    expect(result.current.value).toBe('阿 轩');
    expect(result.current.failed).toBe(true);
    expect(result.current.dirty).toBe(true);

    // Optimistic rollback does not wipe user's typed draft
    rerender({ serverValue: '' });
    expect(result.current.value).toBe('阿 轩');

    // Quiet background retry after transient blip lands the setting automatically
    await act(async () => {
      vi.advanceTimersByTime(PREFERENCE_RETRY_DELAY_MS);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(result.current.failed).toBe(false);
    expect(result.current.dirty).toBe(false);
    expect(result.current.saved).toBe(true);
  });

  it('triggers background save without awaiting/blocking chat send in useChatPreferenceGuard', async () => {
    const client = new QueryClient();
    const events: string[] = [];
    let finishSave!: (ok: boolean) => void;
    const onSave = vi.fn(
      (value: string) =>
        new Promise<boolean>((resolve) => {
          events.push(`save_started:${value}`);
          finishSave = resolve;
        })
    );
    const dispatch = vi.fn(async () => {
      events.push('dispatch_immediately');
    });

    const draftHook = mountHook(() =>
      useDebouncedPreferenceDraft({
        serverValue: '',
        normalize: (raw) => raw.trim(),
        onSave,
      })
    );
    const guardHook = mountHook(() => useChatPreferenceGuard(dispatch), {
      wrapper: ({ children }) => React.createElement(QueryClientProvider, { client }, children),
    });

    act(() => {
      draftHook.result.current.onChange('不要心理描写');
    });

    // Sending chat does NOT block on slow preference save
    await act(async () => {
      await guardHook.result.current.runTurn({ mode: 'send', content: '你好' });
    });

    expect(events).toEqual(['save_started:不要心理描写', 'dispatch_immediately']);

    await act(async () => {
      finishSave(true);
    });
    expect(draftHook.result.current.saved).toBe(true);
  });

  it('only waits for model switching before dispatch, never for background preference saves', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'isMutating').mockImplementation((filters) => {
      const key = filters?.mutationKey;
      if (
        key === generationConfigKeys.patch ||
        key === customReplyStyleKeys.write ||
        key === characterPersonaKeys.write
      ) {
        return 1;
      }
      return 0;
    });
    expect(hasPendingChatPreferences(client)).toBe(false);

    spy.mockImplementation((filters) => (filters?.mutationKey === modelCatalogKeys.select ? 1 : 0));
    expect(hasPendingChatPreferences(client)).toBe(true);
  });

  it('coalesces rapid button clicks without locking UI and retries transient failure once', async () => {
    const calls: string[] = [];
    let resolveFirst!: (ok: boolean) => void;
    const onSave = vi
      .fn<(_key: 'len', value: string) => Promise<boolean>>()
      .mockImplementationOnce(
        (_k, v) =>
          new Promise((resolve) => {
            calls.push(v);
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(async (_k, v) => {
        calls.push(`${v}:fail1`);
        return false;
      })
      .mockImplementationOnce(async (_k, v) => {
        calls.push(`${v}:retry_ok`);
        return true;
      });

    const { result } = mountHook(() => useCoalescedKeyedSave<'len', string>({ onSave }));

    // Rapid clicks: 500-800 -> 800-1300 -> 2000+
    act(() => {
      result.current.save('len', '500-800');
    });
    expect(result.current.optimistic.len).toBe('500-800');

    act(() => {
      result.current.save('len', '800-1300');
    });
    expect(result.current.optimistic.len).toBe('800-1300');

    act(() => {
      result.current.save('len', '2000+');
    });
    expect(result.current.optimistic.len).toBe('2000+');

    // Intermediate 800-1300 was skipped; 2000+ fires after 500-800 finishes, fails once, then auto-retries
    await act(async () => {
      resolveFirst(true);
    });
    expect(calls).toEqual(['500-800', '2000+:fail1']);

    await act(async () => {
      vi.advanceTimersByTime(PREFERENCE_TRANSIENT_RETRY_MS);
    });
    expect(calls).toEqual(['500-800', '2000+:fail1', '2000+:retry_ok']);
    expect(result.current.failed.len).toBeFalsy();
    expect(result.current.optimistic.len).toBeUndefined();
  });
});
