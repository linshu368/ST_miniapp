import {
  CharacterWishBountyNotificationMetadataSchema,
  CharacterWishNotificationMetadataSchema,
  type NotificationItem,
  type SupportMessage,
} from '@miniapp/shared';

export function formatMessageTime(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const pad = (value: number) => String(value).padStart(2, '0');
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const dayDiff = Math.round((startOfToday.getTime() - startOfDay.getTime()) / 86_400_000);

  if (dayDiff <= 0) return `今天 ${clock}`;
  if (dayDiff === 1) return `昨天 ${clock}`;
  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`;
  }
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export interface PendingSupportMessage {
  clientMsgId: string;
  body: string;
  /** 带图的消息：重试时原样再发，本地预览用 previewUrl */
  image?: { base64: string; previewUrl: string };
  status: 'sending' | 'failed';
}

/**
 * 服务端确认后同一条消息会同时存在于会话历史和本地待发列表里，
 * 按 client_msg_id 丢掉已确认的，避免气泡重复。
 */
export function pendingOutbox(
  pending: PendingSupportMessage[],
  confirmed: SupportMessage[]
): PendingSupportMessage[] {
  const confirmedIds = new Set(
    confirmed.map((message) => message.client_msg_id).filter((id): id is string => Boolean(id))
  );
  return pending.filter((item) => !confirmedIds.has(item.clientMsgId));
}

/** Build known internal destinations from validated metadata, never follow arbitrary action URLs. */
export function characterWishNotificationPath(
  item: Pick<NotificationItem, 'kind' | 'metadata'>
): string | null {
  if (item.kind === 'character_wish_bounty') {
    const bounty = CharacterWishBountyNotificationMetadataSchema.safeParse(item.metadata);
    if (!bounty.success) return null;
    // 待分配直接去分配页；其余看心愿详情里的结果。
    return `/wishes/${bounty.data.wish_id}${bounty.data.event === 'allocate_due' ? '/allocate' : ''}`;
  }
  if (item.kind !== 'character_wish_response') return null;
  const metadata = CharacterWishNotificationMetadataSchema.safeParse(item.metadata);
  return metadata.success ? `/wishes/${metadata.data.wish_id}` : null;
}
