'use client';

import { useCallback, type SetStateAction } from 'react';
import { accountScope } from '@/lib/auth/session';
import { activeMemoryDraft, useMemoryDraftStore } from '@/stores/memory-draft-store';

function scopedDraftKey(key: string | null): string | null {
  return key ? `${accountScope()}:${key}` : null;
}

/** 按需读取当前草稿，不订阅 Zustand 更新，用于发送/恢复/引导判断，避免根组件随打字重渲染。 */
export function readMemoryDraft(key: string | null, initialValue = ''): string {
  const scopedKey = scopedDraftKey(key);
  if (!scopedKey) return initialValue;
  return activeMemoryDraft(useMemoryDraftStore.getState().entries[scopedKey])?.text ?? initialValue;
}

/** 按需写入当前草稿，不订阅 Zustand 更新。 */
export function writeMemoryDraft(
  key: string | null,
  next: SetStateAction<string>,
  initialValue = ''
): void {
  const scopedKey = scopedDraftKey(key);
  if (!scopedKey) return;
  const store = useMemoryDraftStore.getState();
  const previous = activeMemoryDraft(store.entries[scopedKey])?.text ?? initialValue;
  store.write(scopedKey, typeof next === 'function' ? next(previous) : next);
}

/** 会话与模块独立；仅在当前应用中恢复文字，不自动发送或保留上传文件。 */
export function useMemoryDraft(key: string | null, initialValue = '') {
  const scopedKey = scopedDraftKey(key);
  const entry = useMemoryDraftStore((state) => (scopedKey ? state.entries[scopedKey] : undefined));
  const active = activeMemoryDraft(entry);
  const value = active?.text ?? initialValue;
  const revision = active?.revision ?? null;

  const setValue = useCallback(
    (next: SetStateAction<string>) => {
      writeMemoryDraft(key, next, initialValue);
    },
    [key, initialValue]
  );

  const clearIfUnchanged = useCallback(
    (submittedValue: string) => {
      if (scopedKey) {
        useMemoryDraftStore
          .getState()
          .clearIfUnchanged(scopedKey, submittedValue, revision, initialValue);
      }
    },
    [scopedKey, revision, initialValue]
  );

  return { value, setValue, hasDraft: active !== undefined, clearIfUnchanged };
}
