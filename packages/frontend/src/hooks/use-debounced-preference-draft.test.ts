// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React, { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { characterPersonaKeys } from '@/lib/api/character-persona';
import { customReplyStyleKeys } from '@/lib/api/custom-reply-styles';
import { hasPendingChatPreferences, useChatPreferenceGuard } from './use-chat-preference-guard';
import {
  PREFERENCE_AUTOSAVE_DEBOUNCE_MS,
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

describe('useDebouncedPreferenceDraft & useChatPreferenceGuard', () => {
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

  it('flushes unsaved draft immediately on unmount (drawer pull-down close / card fold) without onBlur', () => {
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

  it('normalizes display text on blur when normalizeDisplayOnBlur is enabled and preserves draft on save failure', async () => {
    const onSave = vi.fn<(value: string) => Promise<boolean>>().mockResolvedValueOnce(false);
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

    // Simulating optimistic rollback on serverValue does not wipe user's typed draft
    rerender({ serverValue: '' });
    expect(result.current.value).toBe('阿 轩');
  });

  it('flushes dirty draft before dispatching a chat turn via useChatPreferenceGuard', async () => {
    const client = new QueryClient();
    const events: string[] = [];
    const onSave = vi.fn(async (value: string) => {
      events.push(`save:${value}`);
      return true;
    });
    const dispatch = vi.fn(async () => {
      events.push('dispatch');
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
    expect(onSave).not.toHaveBeenCalled();

    await act(async () => {
      await guardHook.result.current.runTurn({ mode: 'send', content: '你好' });
    });

    expect(events).toEqual(['save:不要心理描写', 'dispatch']);
  });

  it('recognizes custom reply style and character persona mutations in hasPendingChatPreferences', () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, 'isMutating').mockImplementation((filters) => {
      const key = filters?.mutationKey;
      if (key === customReplyStyleKeys.write) return 1;
      return 0;
    });
    expect(hasPendingChatPreferences(client)).toBe(true);

    spy.mockImplementation((filters) => {
      const key = filters?.mutationKey;
      if (key === characterPersonaKeys.write) return 1;
      return 0;
    });
    expect(hasPendingChatPreferences(client)).toBe(true);
  });
});
