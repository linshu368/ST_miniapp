import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ME = '00000000-0000-4000-8000-000000000099';
const OTHER = '00000000-0000-4000-8000-0000000000bb';
const ACCOUNT_CREATED_AT = '2026-09-01T00:00:00.000Z';

interface NotificationFixture {
  id: string;
  scope: 'official' | 'personal';
  category: 'announcement' | 'activity' | 'system' | 'interaction';
  title: string;
  body: string;
  published_at: string | null;
  created_at: string;
  user_id: string | null;
  kind: string | null;
  action_path: string | null;
  metadata: unknown;
  is_published: boolean;
  deleted_at: string | null;
  sort_order: number;
}

interface ReadFixture {
  notification_id: string;
  user_id: string;
  read_at: string;
}

const notifications: NotificationFixture[] = [];
const reads: ReadFixture[] = [];

interface Filter {
  op: string;
  column?: string;
  value?: unknown;
}

function matches(row: NotificationFixture, filters: Filter[]): boolean {
  return filters.every((filter) => {
    if (filter.op === 'eq') return row[filter.column as keyof NotificationFixture] === filter.value;
    if (filter.op === 'is') return row[filter.column as keyof NotificationFixture] == filter.value;
    if (filter.op === 'in')
      return (filter.value as string[]).includes(
        String(row[filter.column as keyof NotificationFixture])
      );
    if (filter.op === 'or') {
      return String(filter.value)
        .split(',')
        .some((part) => {
          if (part === 'user_id.is.null') return row.user_id === null;
          if (part.startsWith('user_id.eq.'))
            return row.user_id === part.slice('user_id.eq.'.length);
          return false;
        });
    }
    return true;
  });
}

function query(table: 'notifications' | 'notification_reads') {
  const state: {
    filters: Filter[];
    action: 'select' | 'upsert';
    rows: Array<Record<string, unknown>>;
    limit: number | null;
  } = { filters: [], action: 'select', rows: [], limit: null };

  const execute = () => {
    if (table === 'notification_reads' && state.action === 'upsert') {
      for (const row of state.rows) {
        const exists = reads.some(
          (item) => item.notification_id === row.notification_id && item.user_id === row.user_id
        );
        if (!exists) {
          reads.push({
            notification_id: String(row.notification_id),
            user_id: String(row.user_id),
            read_at: String(row.read_at),
          });
        }
      }
      return { data: null, error: null };
    }
    if (table === 'notification_reads') {
      const userFilter = state.filters.find((f) => f.op === 'eq' && f.column === 'user_id');
      const idFilter = state.filters.find((f) => f.op === 'in' && f.column === 'notification_id');
      const data = reads.filter((row) => {
        if (userFilter && row.user_id !== userFilter.value) return false;
        if (idFilter && !(idFilter.value as string[]).includes(row.notification_id)) return false;
        return true;
      });
      return { data, error: null };
    }
    let rows = notifications.filter((row) => matches(row, state.filters));
    rows = [...rows].sort((left, right) =>
      String(right.published_at ?? right.created_at).localeCompare(
        String(left.published_at ?? left.created_at)
      )
    );
    if (state.limit !== null) rows = rows.slice(0, state.limit);
    return { data: rows, error: null };
  };

  const builder: Record<string, unknown> = {
    select: () => builder,
    eq: (column: string, value: unknown) => {
      state.filters.push({ op: 'eq', column, value });
      return builder;
    },
    is: (column: string, value: unknown) => {
      state.filters.push({ op: 'is', column, value });
      return builder;
    },
    in: (column: string, value: unknown) => {
      state.filters.push({ op: 'in', column, value });
      return builder;
    },
    or: (value: string) => {
      state.filters.push({ op: 'or', value });
      return builder;
    },
    order: () => builder,
    limit: (value: number) => {
      state.limit = value;
      return builder;
    },
    upsert: (rows: Array<Record<string, unknown>>) => {
      state.action = 'upsert';
      state.rows = rows;
      return builder;
    },
    then: (resolve: (value: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
      Promise.resolve(execute()).then(resolve, reject),
  };
  return builder;
}

vi.mock('../lib/db.js', () => ({
  queryRestShapedRows: async (sql: { strings?: readonly string[]; values?: unknown[] }) => {
    const text = (sql.strings ?? []).join(' ');
    const values = sql.values ?? [];
    if (text.includes('and id = any(')) {
      const ids = values[0] as string[];
      const scope = values.length > 1 ? String(values[1]) : undefined;
      return notifications
        .filter(
          (n) =>
            n.is_published &&
            n.deleted_at === null &&
            ids.includes(n.id) &&
            (!scope || n.scope === scope)
        )
        .map((n) => ({ id: n.id, scope: n.scope, user_id: n.user_id }));
    }
    if (text.includes('from features.notifications n')) {
      const userId = String(values[0]);
      const scope = String(values[1]) as 'official' | 'personal';
      const limit = Number(values[values.length - 1] ?? 20);
      const filtered = notifications
        .filter(
          (row) =>
            row.is_published &&
            row.deleted_at === null &&
            row.scope === scope &&
            (scope === 'official'
              ? row.user_id === null || row.user_id === userId
              : row.user_id === userId)
        )
        .sort((left, right) =>
          String(right.published_at ?? right.created_at).localeCompare(
            String(left.published_at ?? left.created_at)
          )
        )
        .slice(0, limit);
      return filtered.map((row) => ({
        ...row,
        read_at:
          reads.find((r) => r.notification_id === row.id && r.user_id === userId)?.read_at ?? null,
      }));
    }
    return [];
  },
  prisma: {
    $executeRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.join(' ');
      if (text.includes('insert into features.notification_reads')) {
        const userId = String(values[0]);
        const readAt = String(values[1]);
        const ids = values[2] as string[];
        for (const notificationId of ids) {
          const exists = reads.some(
            (item) => item.notification_id === notificationId && item.user_id === userId
          );
          if (!exists)
            reads.push({ notification_id: notificationId, user_id: userId, read_at: readAt });
        }
      }
      return 0;
    },
  },
}));

vi.mock('../lib/supabase.js', () => ({
  getSupabaseClient: () => ({ schema: () => ({}) }),
  getDomainDb: () => ({
    from: (table: 'notifications' | 'notification_reads') => query(table),
  }),
}));

vi.mock('../lib/user.js', () => ({
  getOrCreateDbUser: vi.fn(async () => ({ id: ME, created_at: ACCOUNT_CREATED_AT })),
}));

function makeItem(
  suffix: string,
  overrides: Partial<NotificationFixture> = {}
): NotificationFixture {
  const id = `00000000-0000-4000-8000-0000000000${suffix}`;
  return {
    id,
    scope: 'official',
    category: 'announcement',
    title: `公告 ${suffix}`,
    body: `正文 ${suffix}`,
    published_at: '2026-09-25T10:00:00.000Z',
    created_at: '2026-09-25T10:00:00.000Z',
    user_id: null,
    kind: null,
    action_path: null,
    metadata: null,
    is_published: true,
    deleted_at: null,
    sort_order: 0,
    ...overrides,
  };
}

async function buildApp() {
  const { default: notificationRoutes } = await import('./notifications.js');
  const app = Fastify({ logger: false });
  await app.register(notificationRoutes);
  await app.ready();
  return app;
}

describe('GET /api/notifications/entry-digest', () => {
  beforeEach(() => {
    vi.stubEnv('DEV_AUTH_BYPASS', '1');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-26T00:00:00.000Z'));
    notifications.splice(0, notifications.length);
    reads.splice(0, reads.length);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('merges official and personal notifications, exposes top 3 unread, and folds remaining items', async () => {
    const n1 = makeItem('01', {
      scope: 'personal',
      category: 'interaction',
      user_id: ME,
      published_at: '2026-09-25T15:00:00.000Z',
      created_at: '2026-09-25T15:00:00.000Z',
    });
    const n2 = makeItem('02', {
      scope: 'official',
      category: 'announcement',
      published_at: '2026-09-25T14:00:00.000Z',
      created_at: '2026-09-25T14:00:00.000Z',
    });
    const n3 = makeItem('03', {
      scope: 'personal',
      category: 'system',
      user_id: ME,
      published_at: '2026-09-25T13:00:00.000Z',
      created_at: '2026-09-25T13:00:00.000Z',
    });
    const n4Unread = makeItem('04', {
      scope: 'official',
      category: 'activity',
      published_at: '2026-09-25T12:00:00.000Z',
      created_at: '2026-09-25T12:00:00.000Z',
    });
    const n5Read = makeItem('05', {
      scope: 'official',
      category: 'announcement',
      published_at: '2026-09-25T11:00:00.000Z',
      created_at: '2026-09-25T11:00:00.000Z',
    });
    const n6Expired = makeItem('06', {
      scope: 'official',
      category: 'announcement',
      published_at: '2026-09-01T00:00:00.000Z',
      created_at: '2026-09-01T00:00:00.000Z',
    });
    const otherUser = makeItem('07', {
      scope: 'personal',
      category: 'system',
      user_id: OTHER,
      published_at: '2026-09-25T16:00:00.000Z',
      created_at: '2026-09-25T16:00:00.000Z',
    });
    const draft = makeItem('08', {
      is_published: false,
      published_at: '2026-09-25T17:00:00.000Z',
    });

    notifications.push(n1, n2, n3, n4Unread, n5Read, n6Expired, otherUser, draft);
    reads.push({
      notification_id: n5Read.id,
      user_id: ME,
      read_at: '2026-09-25T11:30:00.000Z',
    });

    const app = await buildApp();
    try {
      const res = await app.inject({ method: 'GET', url: '/api/notifications/entry-digest' });
      expect(res.statusCode).toBe(200);
      expect(res.headers['cache-control']).toBe('private, no-store');
      const body = res.json();
      expect(body.data.account_created_at).toBe(ACCOUNT_CREATED_AT);
      expect(body.data.total_unread).toBe(4);
      expect(body.data.unread.map((item: { id: string }) => item.id)).toEqual([
        n1.id,
        n2.id,
        n3.id,
      ]);
      expect(
        body.data.history.map((item: { id: string; is_read: boolean }) => [item.id, item.is_read])
      ).toEqual([
        [n4Unread.id, false],
        [n5Read.id, true],
        [n6Expired.id, true],
      ]);

      // Marking top 3 read removes them from unread and moves them into history
      const readRes = await app.inject({
        method: 'POST',
        url: '/api/notifications/read',
        payload: { ids: [n1.id, n2.id, n3.id] },
      });
      expect(readRes.statusCode).toBe(200);

      const after = await app.inject({ method: 'GET', url: '/api/notifications/entry-digest' });
      expect(after.json().data.total_unread).toBe(1);
      expect(after.json().data.unread.map((item: { id: string }) => item.id)).toEqual([
        n4Unread.id,
      ]);
    } finally {
      await app.close();
    }
  });
});
