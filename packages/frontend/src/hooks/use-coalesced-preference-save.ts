'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export const PREFERENCE_TRANSIENT_RETRY_MS = 1800;

interface KeyWorker<V> {
  desired: V;
  hasDesired: boolean;
  running: boolean;
}

export interface UseCoalescedKeyedSaveOptions<K extends string, V> {
  onSave: (key: K, value: V) => Promise<boolean>;
  retryDelayMs?: number;
}

function clearKeyProp<T extends Record<string, unknown>>(record: T, key: string): T {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest as T;
}

/**
 * 按钮/开关类偏好的即时乐观切换 + 后台最新值合并落库：
 * - 用户连点或反悔改选时界面 0ms 响应，绝不锁死按钮（无 disabled 卡顿感）；
 * - 同一键同一时刻最多一条请求在飞，飞行期间的新点击只保留最后一次目标值，杜绝乱序覆盖；
 * - 首次遇到短暂网络抖动时静默延迟补试一次，避免单次抖动导致后台长期未生效。
 */
export function useCoalescedKeyedSave<K extends string, V>({
  onSave,
  retryDelayMs = PREFERENCE_TRANSIENT_RETRY_MS,
}: UseCoalescedKeyedSaveOptions<K, V>) {
  const [optimistic, setOptimistic] = useState<Partial<Record<K, V>>>({});
  const [pending, setPending] = useState<Partial<Record<K, boolean>>>({});
  const [failed, setFailed] = useState<Partial<Record<K, boolean>>>({});

  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const retryDelayRef = useRef(retryDelayMs);
  retryDelayRef.current = retryDelayMs;
  const mountedRef = useRef(true);
  const workersRef = useRef(new Map<K, KeyWorker<V>>());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const drain = useCallback(async (key: K, worker: KeyWorker<V>) => {
    let hasConfirmed = false;
    let lastConfirmed: V | undefined;

    const tryOnce = async (target: V): Promise<boolean> => {
      try {
        return await onSaveRef.current(key, target);
      } catch {
        return false;
      }
    };

    while (worker.hasDesired) {
      const target = worker.desired;
      worker.hasDesired = false;
      if (hasConfirmed && Object.is(target, lastConfirmed)) continue;

      let ok = await tryOnce(target);
      if (!ok && !worker.hasDesired && retryDelayRef.current > 0) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, retryDelayRef.current);
        });
        if (!worker.hasDesired) ok = await tryOnce(target);
      }
      if (ok) {
        hasConfirmed = true;
        lastConfirmed = target;
      } else if (!worker.hasDesired) {
        if (mountedRef.current) setFailed((prev) => ({ ...prev, [key]: true }));
        break;
      }
    }

    worker.running = false;
    workersRef.current.delete(key);
    if (mountedRef.current) {
      setOptimistic((prev) => clearKeyProp(prev, key));
      setPending((prev) => clearKeyProp(prev, key));
    }
  }, []);

  const save = useCallback(
    (key: K, nextValue: V) => {
      setOptimistic((prev) => ({ ...prev, [key]: nextValue }));
      setPending((prev) => ({ ...prev, [key]: true }));
      setFailed((prev) => (prev[key] ? { ...prev, [key]: false } : prev));

      let worker = workersRef.current.get(key);
      if (!worker) {
        worker = { desired: nextValue, hasDesired: true, running: false };
        workersRef.current.set(key, worker);
      } else {
        worker.desired = nextValue;
        worker.hasDesired = true;
      }
      if (!worker.running) {
        worker.running = true;
        void drain(key, worker);
      }
    },
    [drain]
  );

  const hasOptimistic = useCallback(
    (key: K) => Object.prototype.hasOwnProperty.call(optimistic, key),
    [optimistic]
  );

  return { optimistic, pending, failed, hasOptimistic, save };
}
