import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  config: {
    database: { target: 'test' as 'test' | 'production' },
    supabase: { url: 'https://zoqelpfhurwehlvypryl.supabase.co' },
  },
}));

vi.mock('./config.js', () => ({ config: mocks.config }));

vi.mock('../lib/db.js', () => ({
  prisma: { miniappRuntimeConfig: { findMany: mocks.findMany } },
}));

import {
  clearRuntimeConfigInflightReads,
  fetchRuntimeConfigEntries,
  fetchRuntimeConfigEntry,
  fetchRuntimeConfigEntryStrict,
} from './runtime-config.js';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function row(key: string, version = 1) {
  return { key, value: { key }, text_value: null, version };
}

type DbResult = { data: Array<ReturnType<typeof row>> | null; error: unknown };

/** 单 key、strict 与批量读取现在都走同一个 findMany；保留 { data, error } 形状只为测试写起来直观。 */
function installRuntimeConfigDb(input: {
  readRows?: (keys: readonly string[]) => Promise<DbResult>;
}) {
  const readRows = vi.fn(
    input.readRows ??
      (async (keys: readonly string[]): Promise<DbResult> => ({
        data: keys.map((key) => row(key)),
        error: null,
      }))
  );
  mocks.findMany.mockImplementation(async (args: { where: { key: { in: string[] } } }) => {
    const { data, error } = await readRows(args.where.key.in);
    if (error) throw error;
    return data ?? [];
  });
  return { readRows };
}

describe('runtime config in-flight reads', () => {
  beforeEach(() => {
    clearRuntimeConfigInflightReads();
    mocks.findMany.mockReset();
  });

  it('collapses concurrent non-strict reads for the same key', async () => {
    const pending = deferred<{ data: Array<ReturnType<typeof row>>; error: null }>();
    const { readRows } = installRuntimeConfigDb({ readRows: () => pending.promise });

    const first = fetchRuntimeConfigEntry('same-key');
    const second = fetchRuntimeConfigEntry('same-key');
    await Promise.resolve();
    expect(readRows).toHaveBeenCalledOnce();

    pending.resolve({ data: [row('same-key')], error: null });
    await expect(Promise.all([first, second])).resolves.toEqual([
      { value: { key: 'same-key' }, textValue: null, version: 1 },
      { value: { key: 'same-key' }, textValue: null, version: 1 },
    ]);
  });

  it('keeps strict and caller-cancellable reads independent', async () => {
    const { readRows } = installRuntimeConfigDb({});
    const signalA = new AbortController().signal;
    const signalB = new AbortController().signal;

    await Promise.all([
      fetchRuntimeConfigEntry('key', signalA),
      fetchRuntimeConfigEntry('key', signalB),
      fetchRuntimeConfigEntryStrict('key'),
      fetchRuntimeConfigEntryStrict('key'),
    ]);

    expect(readRows).toHaveBeenCalledTimes(4);
  });

  it('clears a failed single-key read so the next request can recover', async () => {
    const { readRows } = installRuntimeConfigDb({
      readRows: vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { message: 'temporary failure' } })
        .mockResolvedValueOnce({ data: [row('recover')], error: null }),
    });

    await expect(fetchRuntimeConfigEntry('recover')).resolves.toBeNull();
    await expect(fetchRuntimeConfigEntry('recover')).resolves.toEqual({
      value: { key: 'recover' },
      textValue: null,
      version: 1,
    });
    expect(readRows).toHaveBeenCalledTimes(2);
  });

  it('normalizes an identical key set and returns independent maps', async () => {
    const pending = deferred<{ data: Array<ReturnType<typeof row>>; error: null }>();
    const { readRows } = installRuntimeConfigDb({ readRows: () => pending.promise });

    const first = fetchRuntimeConfigEntries(['beta', 'alpha', 'alpha']);
    const second = fetchRuntimeConfigEntries(['alpha', 'beta']);
    await Promise.resolve();
    expect(readRows).toHaveBeenCalledOnce();
    expect(readRows).toHaveBeenCalledWith(['alpha', 'beta']);

    pending.resolve({ data: [row('alpha'), row('beta')], error: null });
    const [firstMap, secondMap] = await Promise.all([first, second]);
    expect(firstMap).not.toBe(secondMap);
    expect([...firstMap.keys()]).toEqual(['alpha', 'beta']);
    firstMap.delete('alpha');
    expect(secondMap.has('alpha')).toBe(true);
  });

  it('clears a failed batch so the next request can recover', async () => {
    const { readRows } = installRuntimeConfigDb({
      readRows: vi
        .fn()
        .mockResolvedValueOnce({ data: null, error: { message: 'temporary failure' } })
        .mockResolvedValueOnce({ data: [row('recover')], error: null }),
    });

    await expect(fetchRuntimeConfigEntries(['recover'])).resolves.toEqual(new Map());
    const recovered = await fetchRuntimeConfigEntries(['recover']);

    expect(recovered.get('recover')).toEqual({
      value: { key: 'recover' },
      textValue: null,
      version: 1,
    });
    expect(readRows).toHaveBeenCalledTimes(2);
  });

  it('merges different non-strict key sets while keeping caller cancellation isolated', async () => {
    const { readRows } = installRuntimeConfigDb({});

    await Promise.all([
      fetchRuntimeConfigEntries(['alpha']),
      fetchRuntimeConfigEntries(['beta']),
      fetchRuntimeConfigEntries(['alpha'], new AbortController().signal),
      fetchRuntimeConfigEntries(['alpha'], new AbortController().signal),
    ]);

    expect(readRows).toHaveBeenCalledTimes(3);
    expect(readRows).toHaveBeenCalledWith(['alpha', 'beta']);
  });
});

it('merges single and batch configuration reads and reuses short-TTL cache until expiry', async () => {
  vi.useFakeTimers();
  try {
    clearRuntimeConfigInflightReads();
    const { readRows } = installRuntimeConfigDb({});
    const [single, multiple] = await Promise.all([
      fetchRuntimeConfigEntry('pricing'),
      fetchRuntimeConfigEntries(['instructions', 'window']),
    ]);
    expect(readRows).toHaveBeenCalledExactlyOnceWith(['instructions', 'pricing', 'window']);
    expect(single).toMatchObject({ value: { key: 'pricing' } });
    expect([...multiple.keys()].sort()).toEqual(['instructions', 'window']);
    // TTL 内复用短缓存，不重复查库
    await fetchRuntimeConfigEntry('pricing');
    expect(readRows).toHaveBeenCalledTimes(1);
    // 超过 10s TTL 后自动重新查库
    await vi.advanceTimersByTimeAsync(10_001);
    await fetchRuntimeConfigEntry('pricing');
    expect(readRows).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
