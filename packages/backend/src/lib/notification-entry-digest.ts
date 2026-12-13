import {
  ENTRY_NOTIFICATION_HISTORY_LIMIT,
  ENTRY_NOTIFICATION_UNREAD_LIMIT,
  type EntryNotificationDigestData,
  type NotificationItem,
} from '@miniapp/shared';

function notificationTimestamp(
  item: Pick<NotificationItem, 'published_at' | 'created_at'>
): number {
  const published = Date.parse(item.published_at);
  if (Number.isFinite(published)) return published;
  const created = Date.parse(item.created_at);
  return Number.isFinite(created) ? created : 0;
}

export function compareNotificationsNewestFirst(
  left: Pick<NotificationItem, 'id' | 'published_at' | 'created_at'>,
  right: Pick<NotificationItem, 'id' | 'published_at' | 'created_at'>
): number {
  const diff = notificationTimestamp(right) - notificationTimestamp(left);
  if (diff !== 0) return diff;
  const createdDiff = Date.parse(right.created_at) - Date.parse(left.created_at);
  if (Number.isFinite(createdDiff) && createdDiff !== 0) return createdDiff;
  return left.id.localeCompare(right.id);
}

/**
 * 合并官方公告与个人通知，按时间倒序拆分：
 * - unread：未读前 3 条，用于回访弹窗直接呈现；
 * - history：第 4 条起的未读 + 近期已读，用于默认折叠的往期列表。
 */
export function buildEntryNotificationDigest(
  items: NotificationItem[],
  accountCreatedAt: string
): EntryNotificationDigestData {
  const unique = new Map<string, NotificationItem>();
  for (const item of items) {
    if (!unique.has(item.id)) unique.set(item.id, item);
  }
  const sorted = [...unique.values()].sort(compareNotificationsNewestFirst);
  const allUnread: NotificationItem[] = [];
  const allRead: NotificationItem[] = [];
  for (const item of sorted) {
    (item.is_read ? allRead : allUnread).push(item);
  }
  return {
    account_created_at: accountCreatedAt,
    unread: allUnread.slice(0, ENTRY_NOTIFICATION_UNREAD_LIMIT),
    history: [...allUnread.slice(ENTRY_NOTIFICATION_UNREAD_LIMIT), ...allRead].slice(
      0,
      ENTRY_NOTIFICATION_HISTORY_LIMIT
    ),
    total_unread: allUnread.length,
  };
}
