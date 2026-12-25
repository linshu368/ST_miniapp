import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Prisma } from '@prisma/client';
import {
  fail,
  isOutsideNotificationUnreadWindow,
  NOTIFICATION_UNREAD_WINDOW_MS,
  ok,
  parseClientSurface,
  VipExpiryNotificationMetadataSchema,
  CharacterWishBountyNotificationMetadataSchema,
  CharacterWishNotificationMetadataSchema,
  NotificationKindSchema,
  type EntryNotificationDigestData,
  type GetNotificationDetailData,
  type GetNotificationsData,
  type MarkNotificationsReadData,
  type MarkNotificationsReadRequest,
  type NotificationItem,
  type NotificationScope,
  type NotificationUnreadCountData,
} from '@miniapp/shared';
import { prisma, queryRestShapedRows } from '../lib/db.js';
import { buildEntryNotificationDigest } from '../lib/notification-entry-digest.js';
import { isNotificationVisibleToUser, parseNotificationScope } from '../lib/notification-scope.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { fetchEntryFeedbackCampaigns } from '../features/feedback-campaigns/user-service.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const READ_ID_LIMIT = 20;
const LIST_LIMIT = 50;
const ENTRY_DIGEST_SCOPE_LIMIT = 20;
const NOTIFICATION_TIMEOUT_MS = 5_000;

interface NotificationRow {
  id: string;
  scope: NotificationScope;
  category: NotificationItem['category'];
  title: string;
  body: string;
  published_at: string | null;
  created_at: string;
  user_id: string | null;
  kind: string | null;
  action_path: string | null;
  metadata: unknown;
  read_at?: string | null;
}

export default async function notificationRoutes(app: FastifyInstance) {
  registerNotificationList(app);

  registerNotificationUnread(app);

  registerNotificationEntryDigest(app);

  // 打开列表不能批量已读。写入目标只有两种：显式 ids，或玩家点「全部已读」时的 scope + all。
  // 重复调用只保持已读。
  registerNotificationRead(app);

  registerNotificationDetail(app);
}

function registerNotificationList(app: FastifyInstance) {
  app.get('/api/notifications', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const query = request.query as { scope?: string; cursor?: string };
    const scope = query.scope === undefined ? 'official' : parseNotificationScope(query.scope);
    if (!scope) return reply.status(400).send(fail('INVALID_SCOPE', '消息分类无效'));

    const user = await getOrCreateDbUser(request.user);
    const ownerFilter =
      scope === 'official'
        ? Prisma.sql`(n.user_id is null or n.user_id = ${user.id}::uuid)`
        : Prisma.sql`n.user_id = ${user.id}::uuid`;
    const cursorFilter = query.cursor
      ? Prisma.sql`and n.created_at < ${query.cursor}::timestamptz`
      : Prisma.empty;
    const orderCol = scope === 'official' ? Prisma.sql`n.published_at` : Prisma.sql`n.created_at`;

    let rows: NotificationRow[];
    try {
      rows = await queryRestShapedRows<NotificationRow>(
        Prisma.sql`
          select n.id, n.scope, n.category, n.title, n.body, n.published_at, n.created_at,
                 n.user_id, n.kind, n.action_path, n.metadata, r.read_at
          from features.notifications n
          left join features.notification_reads r
            on r.notification_id = n.id and r.user_id = ${user.id}::uuid
          where n.scope = ${scope}
            and n.is_published = true
            and n.deleted_at is null
            and ${ownerFilter}
            ${cursorFilter}
          order by n.sort_order asc, ${orderCol} desc
          limit ${LIST_LIMIT + 1}
        `,
        AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
      );
    } catch (error) {
      request.log.error({ err: error, event: 'notification.list_failed' }, '读取消息失败');
      throw new Error('读取消息失败', { cause: error });
    }
    const page = rows.slice(0, LIST_LIMIT);
    const now = Date.now();
    const notifications = page.map((item) => mapNotification(item, isRowRead(item, now)));
    return reply.send(
      ok<GetNotificationsData>({
        notifications,
        next_cursor: rows.length > LIST_LIMIT ? (page.at(-1)?.created_at ?? null) : null,
      })
    );
  });
}

function registerNotificationUnread(app: FastifyInstance) {
  app.get(
    '/api/notifications/unread-count',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const user = await getOrCreateDbUser(request.user);
      const cutoff = new Date(Date.now() - NOTIFICATION_UNREAD_WINDOW_MS).toISOString();
      // 单条直连聚合 SQL 替代两轮 4 次 REST 查询。
      const rows = await queryRestShapedRows<{ official: number; personal: number }>(
        Prisma.sql`
          select
            count(*) filter (
              where n.scope = 'official' and (n.user_id is null or n.user_id = ${user.id}::uuid)
            )::int as official,
            count(*) filter (
              where n.scope = 'personal' and n.user_id = ${user.id}::uuid
            )::int as personal
          from features.notifications n
          left join features.notification_reads r
            on r.notification_id = n.id and r.user_id = ${user.id}::uuid
          where n.is_published = true
            and n.deleted_at is null
            and n.published_at >= ${cutoff}::timestamptz
            and r.notification_id is null
            and (
              (n.scope = 'official' and (n.user_id is null or n.user_id = ${user.id}::uuid))
              or (n.scope = 'personal' and n.user_id = ${user.id}::uuid)
            )
        `,
        AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
      ).catch((error: unknown) => {
        throw new Error('读取未读消息失败', { cause: error });
      });
      const official = Number(rows[0]?.official) || 0;
      const personal = Number(rows[0]?.personal) || 0;
      return reply.send(
        ok<NotificationUnreadCountData>({ official, personal, total: official + personal })
      );
    }
  );
}

async function fetchRecentScopeRows(
  userId: string,
  scope: NotificationScope
): Promise<NotificationRow[]> {
  const ownerFilter =
    scope === 'official'
      ? Prisma.sql`(n.user_id is null or n.user_id = ${userId}::uuid)`
      : Prisma.sql`n.user_id = ${userId}::uuid`;
  const orderCol = scope === 'official' ? Prisma.sql`n.published_at` : Prisma.sql`n.created_at`;
  try {
    return await queryRestShapedRows<NotificationRow>(
      Prisma.sql`
        select n.id, n.scope, n.category, n.title, n.body, n.published_at, n.created_at,
               n.user_id, n.kind, n.action_path, n.metadata, r.read_at
        from features.notifications n
        left join features.notification_reads r
          on r.notification_id = n.id and r.user_id = ${userId}::uuid
        where n.scope = ${scope}
          and n.is_published = true
          and n.deleted_at is null
          and ${ownerFilter}
        order by ${orderCol} desc
        limit ${ENTRY_DIGEST_SCOPE_LIMIT}
      `,
      AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
    );
  } catch (error) {
    throw new Error('读取消息摘要失败', { cause: error });
  }
}

function registerNotificationEntryDigest(app: FastifyInstance) {
  app.get(
    '/api/notifications/entry-digest',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const query = (request.query ?? {}) as { surface?: string };
      const surface = parseClientSurface(query.surface);
      const user = await getOrCreateDbUser(request.user);
      const [officialRows, personalRows, feedbackCampaigns] = await Promise.all([
        fetchRecentScopeRows(user.id, 'official'),
        fetchRecentScopeRows(user.id, 'personal'),
        surface
          ? fetchEntryFeedbackCampaigns(user.id, surface, request.log)
          : Promise.resolve(undefined),
      ]).catch((err) => {
        request.log.error(
          { err, event: 'notification.entry_digest_failed' },
          '读取回访公告摘要失败'
        );
        throw err;
      });
      const combined = [...officialRows, ...personalRows];
      const now = Date.now();
      const mapped = combined.map((item) => mapNotification(item, isRowRead(item, now)));
      const digest = buildEntryNotificationDigest(mapped, user.created_at);
      const payload: EntryNotificationDigestData =
        feedbackCampaigns !== undefined
          ? { ...digest, feedback_campaigns: feedbackCampaigns }
          : digest;
      return reply
        .header('Cache-Control', 'private, no-store')
        .send(ok<EntryNotificationDigestData>(payload));
    }
  );
}

function registerNotificationRead(app: FastifyInstance) {
  app.post(
    '/api/notifications/read',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const body = (request.body ?? {}) as MarkNotificationsReadRequest;
      let scope: NotificationScope | undefined;
      if (body.scope !== undefined) {
        const parsed = parseNotificationScope(body.scope);
        if (!parsed) return reply.status(400).send(fail('INVALID_SCOPE', '消息分类无效'));
        scope = parsed;
      }
      if (body.all !== undefined) {
        if (body.all !== true || !scope || body.ids !== undefined) {
          return reply.status(400).send(fail('INVALID_READ_TARGET', '请选择要标记的消息'));
        }
        const user = await getOrCreateDbUser(request.user);
        const unreadIds = await listUnreadIds(user.id, scope);
        await upsertReads(request, user.id, unreadIds);
        request.log.info(
          { event: 'notification.read_all', scope, marked: unreadIds.length },
          '全部标记已读'
        );
        return reply.send(ok<MarkNotificationsReadData>({ marked: unreadIds.length }));
      }
      const ids = normalizeReadIds(body.ids);
      if (!ids) return reply.status(400).send(fail('INVALID_READ_TARGET', '请选择要标记的消息'));

      const user = await getOrCreateDbUser(request.user);
      const visibleIds = await listVisibleIds(user.id, scope, ids);
      await upsertReads(request, user.id, visibleIds);
      return reply.send(ok<MarkNotificationsReadData>({ marked: visibleIds.length }));
    }
  );
}

function registerNotificationDetail(app: FastifyInstance) {
  app.get(
    '/api/notifications/:id',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const { id } = request.params as { id: string };
      if (!UUID_RE.test(id)) {
        return reply.status(400).send(fail('INVALID_NOTIFICATION_ID', '消息不存在'));
      }

      const user = await getOrCreateDbUser(request.user);
      let rows: NotificationRow[];
      try {
        rows = await queryRestShapedRows<NotificationRow>(
          Prisma.sql`
            select n.id, n.scope, n.category, n.title, n.body, n.published_at, n.created_at,
                   n.user_id, n.kind, n.action_path, n.metadata, r.read_at
            from features.notifications n
            left join features.notification_reads r
              on r.notification_id = n.id and r.user_id = ${user.id}::uuid
            where n.id = ${id}::uuid
              and n.is_published = true
              and n.deleted_at is null
            limit 1
          `,
          AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
        );
      } catch (error) {
        request.log.error({ err: error, event: 'notification.detail_failed' }, '读取消息详情失败');
        throw new Error('读取消息详情失败', { cause: error });
      }
      const row = rows[0] ?? null;
      if (!row || !isNotificationVisibleToUser(row, user.id)) {
        return reply.status(404).send(fail('NOTIFICATION_NOT_FOUND', '消息不存在'));
      }
      return reply.send(
        ok<GetNotificationDetailData>({
          notification: mapNotification(row, isRowRead(row, Date.now())),
        })
      );
    }
  );
}

function normalizeReadIds(ids: MarkNotificationsReadRequest['ids']): string[] | null {
  if (!Array.isArray(ids)) return null;
  const unique = [...new Set(ids.filter((id) => UUID_RE.test(id)))];
  if (unique.length === 0 || unique.length > READ_ID_LIMIT) return null;
  return unique;
}

function isRowRead(
  row: Pick<NotificationRow, 'published_at' | 'created_at' | 'read_at'>,
  nowMs: number
): boolean {
  return (
    Boolean(row.read_at) ||
    isOutsideNotificationUnreadWindow(row.published_at ?? row.created_at, nowMs)
  );
}

/** 已发布的行都有 published_at（只有草稿为空），所以窗口直接按它过滤。 */
async function listUnreadIds(userId: string, scope: NotificationScope): Promise<string[]> {
  const cutoff = new Date(Date.now() - NOTIFICATION_UNREAD_WINDOW_MS).toISOString();
  const ownerFilter =
    scope === 'official'
      ? Prisma.sql`(n.user_id is null or n.user_id = ${userId}::uuid)`
      : Prisma.sql`n.user_id = ${userId}::uuid`;
  try {
    const rows = await queryRestShapedRows<{ id: string }>(
      Prisma.sql`
        select n.id
        from features.notifications n
        left join features.notification_reads r
          on r.notification_id = n.id and r.user_id = ${userId}::uuid
        where n.scope = ${scope}
          and n.is_published = true
          and n.deleted_at is null
          and n.published_at >= ${cutoff}::timestamptz
          and ${ownerFilter}
          and r.notification_id is null
      `,
      AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
    );
    return rows.map((row) => row.id);
  } catch (error) {
    throw new Error('读取未读消息失败', { cause: error });
  }
}

async function upsertReads(
  request: FastifyRequest,
  userId: string,
  notificationIds: string[]
): Promise<void> {
  if (notificationIds.length === 0) return;
  const readAt = new Date().toISOString();
  try {
    await prisma.$executeRaw`
      insert into features.notification_reads (notification_id, user_id, read_at)
      select id, ${userId}::uuid, ${readAt}::timestamptz
      from unnest(${notificationIds}::uuid[]) as id
      on conflict (notification_id, user_id) do update set read_at = excluded.read_at
    `;
  } catch (error) {
    request.log.error({ err: error, event: 'notification.read_failed' }, '标记消息已读失败');
    throw new Error('标记消息已读失败', { cause: error });
  }
}

async function listVisibleIds(
  userId: string,
  scope: NotificationScope | undefined,
  ids: string[]
): Promise<string[]> {
  const scopeFilter = scope ? Prisma.sql`and scope = ${scope}` : Prisma.empty;
  try {
    const rows = await queryRestShapedRows<{
      id: string;
      scope: NotificationScope;
      user_id: string | null;
    }>(
      Prisma.sql`
        select id, scope, user_id
        from features.notifications
        where is_published = true
          and deleted_at is null
          and id = any(${ids}::uuid[])
          ${scopeFilter}
      `,
      AbortSignal.timeout(NOTIFICATION_TIMEOUT_MS)
    );
    return rows
      .filter((row) =>
        isNotificationVisibleToUser({ scope: row.scope, user_id: row.user_id }, userId)
      )
      .map((row) => row.id);
  } catch (error) {
    throw new Error('读取消息失败', { cause: error });
  }
}

function mapNotification(row: NotificationRow, isRead: boolean): NotificationItem {
  const parsedKind = NotificationKindSchema.safeParse(row.kind);
  const kind = parsedKind.success ? parsedKind.data : null;
  const metadata = (
    kind === 'character_wish_response'
      ? CharacterWishNotificationMetadataSchema
      : kind === 'character_wish_bounty'
        ? CharacterWishBountyNotificationMetadataSchema
        : VipExpiryNotificationMetadataSchema
  ).safeParse(row.metadata);
  return {
    id: row.id,
    scope: row.scope,
    category: row.category,
    title: row.title,
    body: row.body,
    published_at: row.published_at ?? row.created_at,
    created_at: row.created_at,
    is_read: isRead,
    kind,
    action_path: typeof row.action_path === 'string' ? row.action_path : null,
    metadata: metadata.success ? metadata.data : null,
  };
}
