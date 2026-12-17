'use client';

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { registerPreferenceDraftFlusher } from './use-chat-preference-guard';

/** 停笔后防抖自动落库时长：避免逐字请求压垮接口，同时保证用户写完 1.5 秒内无需手动失焦即生效。 */
export const PREFERENCE_AUTOSAVE_DEBOUNCE_MS = 1500;
/** 首次落库遇到短暂网络抖动时的后台自动重试延迟（同一内容仅自动补试 1 次，避免 4xx 死循环）。 */
export const PREFERENCE_RETRY_DELAY_MS = 2000;

const identity = (value: string) => value;

export interface UseDebouncedPreferenceDraftOptions {
  serverValue: string;
  enabled?: boolean;
  debounceMs?: number;
  retryDelayMs?: number;
  normalize?: (raw: string) => string;
  /** 仅在显式失焦时整理输入框内展示文本（如折叠多余空格），避免打字中途吞掉空格或换行。 */
  normalizeDisplayOnBlur?: boolean;
  onSave: (normalizedValue: string) => Promise<boolean>;
}

export interface DebouncedPreferenceDraft {
  value: string;
  dirty: boolean;
  saving: boolean;
  saved: boolean;
  failed: boolean;
  onChange: (nextValue: string) => void;
  onBlur: () => void;
  onCompositionStart: () => void;
  onCompositionEnd: () => void;
  flush: () => Promise<boolean>;
}

interface DraftRefs {
  normalize: MutableRefObject<(raw: string) => string>;
  onSave: MutableRefObject<(normalizedValue: string) => Promise<boolean>>;
  enabled: MutableRefObject<boolean>;
  debounceMs: MutableRefObject<number>;
  retryDelayMs: MutableRefObject<number>;
  value: MutableRefObject<string>;
  baseline: MutableRefObject<string>;
  dirty: MutableRefObject<boolean>;
  composing: MutableRefObject<boolean>;
  mounted: MutableRefObject<boolean>;
  timer: MutableRefObject<number | null>;
  retryTimer: MutableRefObject<number | null>;
  autoRetriedTarget: MutableRefObject<string | null>;
  inFlight: MutableRefObject<Promise<boolean> | null>;
}

function useDraftFlushLifecycle(
  refs: DraftRefs,
  clearTimers: () => void,
  flush: () => Promise<boolean>
) {
  useEffect(() => {
    refs.mounted.current = true;
    const unregister = registerPreferenceDraftFlusher({
      isDirty: () =>
        refs.enabled.current &&
        refs.dirty.current &&
        refs.normalize.current(refs.value.current) !== refs.baseline.current,
      flush,
    });
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && refs.dirty.current) void flush();
    };
    const onPageHide = () => {
      if (refs.dirty.current) void flush();
    };
    const onOnline = () => {
      if (refs.dirty.current) {
        refs.autoRetriedTarget.current = null;
        void flush();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('online', onOnline);
    return () => {
      refs.mounted.current = false;
      unregister();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('online', onOnline);
      clearTimers();
      if (refs.dirty.current) void flush();
    };
  }, [clearTimers, flush, refs]);
}

async function executeDraftSave(
  refs: DraftRefs,
  setters: {
    setDirty: (value: boolean) => void;
    setSaving: (value: boolean) => void;
    setSaved: (value: boolean) => void;
    setFailed: (value: boolean) => void;
  },
  scheduleRetry: (target: string) => void
): Promise<boolean> {
  const target = refs.normalize.current(refs.value.current);
  if (target === refs.baseline.current) {
    refs.dirty.current = false;
    refs.autoRetriedTarget.current = null;
    if (refs.mounted.current) {
      setters.setDirty(false);
      setters.setFailed(false);
    }
    return true;
  }
  if (refs.mounted.current) {
    setters.setSaving(true);
    setters.setFailed(false);
    setters.setSaved(false);
  }
  let ok = false;
  try {
    ok = await refs.onSave.current(target);
  } catch {
    ok = false;
  }
  if (ok) {
    refs.baseline.current = target;
    refs.autoRetriedTarget.current = null;
    if (refs.normalize.current(refs.value.current) === target) {
      refs.dirty.current = false;
      if (refs.mounted.current) {
        setters.setDirty(false);
        setters.setSaving(false);
        setters.setSaved(true);
      }
      return true;
    }
    if (refs.timer.current === null && !refs.composing.current) {
      return await executeDraftSave(refs, setters, scheduleRetry);
    }
    if (refs.mounted.current) setters.setSaving(false);
    return true;
  }
  if (refs.mounted.current) {
    setters.setSaving(false);
    setters.setFailed(true);
    setters.setSaved(false);
  }
  scheduleRetry(target);
  return false;
}

function useDraftRefs({
  serverValue,
  enabled,
  debounceMs,
  retryDelayMs,
  normalize,
  onSave,
}: Required<Omit<UseDebouncedPreferenceDraftOptions, 'normalizeDisplayOnBlur'>>): DraftRefs {
  const normalizeRef = useRef(normalize);
  normalizeRef.current = normalize;
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const debounceMsRef = useRef(debounceMs);
  debounceMsRef.current = debounceMs;
  const retryDelayMsRef = useRef(retryDelayMs);
  retryDelayMsRef.current = retryDelayMs;
  const valueRef = useRef(serverValue);
  const baselineRef = useRef(normalize(serverValue));
  const dirtyRef = useRef(false);
  const composingRef = useRef(false);
  const mountedRef = useRef(true);
  const timerRef = useRef<number | null>(null);
  const retryTimerRef = useRef<number | null>(null);
  const autoRetriedTargetRef = useRef<string | null>(null);
  const inFlightRef = useRef<Promise<boolean> | null>(null);
  const refsRef = useRef<DraftRefs>({
    normalize: normalizeRef,
    onSave: onSaveRef,
    enabled: enabledRef,
    debounceMs: debounceMsRef,
    retryDelayMs: retryDelayMsRef,
    value: valueRef,
    baseline: baselineRef,
    dirty: dirtyRef,
    composing: composingRef,
    mounted: mountedRef,
    timer: timerRef,
    retryTimer: retryTimerRef,
    autoRetriedTarget: autoRetriedTargetRef,
    inFlight: inFlightRef,
  });
  return refsRef.current;
}

export function useDebouncedPreferenceDraft({
  serverValue,
  enabled = true,
  debounceMs = PREFERENCE_AUTOSAVE_DEBOUNCE_MS,
  retryDelayMs = PREFERENCE_RETRY_DELAY_MS,
  normalize = identity,
  normalizeDisplayOnBlur = false,
  onSave,
}: UseDebouncedPreferenceDraftOptions): DebouncedPreferenceDraft {
  const [value, setValue] = useState(serverValue);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [failed, setFailed] = useState(false);

  const refs = useDraftRefs({ serverValue, enabled, debounceMs, retryDelayMs, normalize, onSave });

  const clearTimers = useCallback(() => {
    if (refs.timer.current !== null) {
      window.clearTimeout(refs.timer.current);
      refs.timer.current = null;
    }
    if (refs.retryTimer.current !== null) {
      window.clearTimeout(refs.retryTimer.current);
      refs.retryTimer.current = null;
    }
  }, [refs]);

  useEffect(() => {
    if (refs.dirty.current || refs.inFlight.current !== null) return;
    refs.baseline.current = refs.normalize.current(serverValue);
    if (refs.value.current !== serverValue) {
      refs.value.current = serverValue;
      setValue(serverValue);
    }
  }, [refs, serverValue]);

  const flush = useCallback((): Promise<boolean> => {
    clearTimers();
    if (!refs.enabled.current) return Promise.resolve(true);
    const setters = { setDirty, setSaving, setSaved, setFailed };
    const scheduleRetry = (target: string) => {
      if (refs.retryDelayMs.current <= 0 || refs.autoRetriedTarget.current === target) return;
      refs.autoRetriedTarget.current = target;
      refs.retryTimer.current = window.setTimeout(() => {
        refs.retryTimer.current = null;
        if (refs.dirty.current) void flush();
      }, refs.retryDelayMs.current);
    };
    const next = refs.inFlight.current
      ? refs.inFlight.current.then(() => executeDraftSave(refs, setters, scheduleRetry))
      : executeDraftSave(refs, setters, scheduleRetry);
    const tracked = next.finally(() => {
      if (refs.inFlight.current === tracked) refs.inFlight.current = null;
    });
    refs.inFlight.current = tracked;
    return tracked;
  }, [clearTimers, refs]);

  const scheduleAutoSave = useCallback(() => {
    clearTimers();
    if (refs.composing.current || !refs.dirty.current) return;
    refs.timer.current = window.setTimeout(() => {
      refs.timer.current = null;
      void flush();
    }, refs.debounceMs.current);
  }, [clearTimers, flush, refs]);

  useDraftFlushLifecycle(refs, clearTimers, flush);

  return {
    value,
    dirty,
    saving,
    saved,
    failed,
    onChange: (nextValue: string) => {
      refs.value.current = nextValue;
      refs.autoRetriedTarget.current = null;
      setValue(nextValue);
      const nextDirty = refs.normalize.current(nextValue) !== refs.baseline.current;
      refs.dirty.current = nextDirty;
      setDirty(nextDirty);
      setSaved(false);
      setFailed(false);
      if (nextDirty) scheduleAutoSave();
      else clearTimers();
    },
    onBlur: () => {
      refs.composing.current = false;
      if (normalizeDisplayOnBlur) {
        const cleaned = refs.normalize.current(refs.value.current);
        if (cleaned !== refs.value.current) {
          refs.value.current = cleaned;
          setValue(cleaned);
        }
      }
      void flush();
    },
    onCompositionStart: () => {
      refs.composing.current = true;
      clearTimers();
    },
    onCompositionEnd: () => {
      refs.composing.current = false;
      if (refs.dirty.current) scheduleAutoSave();
    },
    flush,
  };
}
