/** 把一段对话的画图记录折叠成每条回复一个状态：该显示哪张 + 画过几张 + 是否在画 + 上次为什么没画出来。 */
import type { ChatReplyImage, ReplyImageState } from '@miniapp/shared';
import {
  CHAT_IMAGE_STALE_SECONDS,
  type ChatImageCharge,
  type ChatImageRow,
  type ChatReplyImageRepository,
} from '../../infrastructure/repositories/ChatReplyImageRepository.js';
import { signChatImages } from './storage.js';

type ChargeReader = Pick<ChatReplyImageRepository, 'readCharges'>;

function billingOf(charge: ChatImageCharge | undefined) {
  const free = charge?.billing_mode === 'free_trial';
  return {
    billing_mode: free ? ('free_trial' as const) : ('paid' as const),
    free_trial_ordinal: free ? (charge?.free_trial_ordinal ?? null) : null,
    price_label: charge && !free ? `${Number(charge.charged_credits)} 星尘` : '',
  };
}

/** 画好的图转成前端要的样子；签不出地址的那张先不给，下次再取。 */
export async function toReplyImages(
  rows: ChatImageRow[],
  repository: ChargeReader
): Promise<ChatReplyImage[]> {
  const drawn = rows.flatMap(({ id, status, storage_path: path, width, height }) =>
    status === 'ready' && path && width && height ? [{ id, path, width, height }] : []
  );
  if (!drawn.length) return [];
  const [urls, charges] = await Promise.all([
    signChatImages(drawn.map((row) => row.path)),
    repository.readCharges(drawn.map((row) => row.id)),
  ]);
  return drawn.flatMap(({ id, path, width, height }) => {
    const url = urls.get(path);
    return url ? [{ id, url, width, height, ...billingOf(charges.get(id)) }] : [];
  });
}

/** 画好的时间和被选中的时间，谁晚算谁：选过旧图之后又画了新的，显示新的 */
const shownAt = (row: ChatImageRow) =>
  Math.max(Date.parse(row.updated_at), row.shown_at ? Date.parse(row.shown_at) : 0);

export async function toReplyImageStates(
  rows: ChatImageRow[],
  repository: ChargeReader
): Promise<ReplyImageState[]> {
  const latest = new Map<string, ChatImageRow>();
  const shown = new Map<string, ChatImageRow>();
  const counts = new Map<string, number>();
  for (const row of rows) {
    latest.set(row.message_id, row);
    if (row.status !== 'ready') continue;
    counts.set(row.message_id, (counts.get(row.message_id) ?? 0) + 1);
    const current = shown.get(row.message_id);
    if (!current || shownAt(row) >= shownAt(current)) shown.set(row.message_id, row);
  }
  const images = new Map(
    (await toReplyImages([...shown.values()], repository)).map((image) => [image.id, image])
  );
  const staleBefore = Date.now() - CHAT_IMAGE_STALE_SECONDS * 1000;
  return [...latest.values()].map((last) => {
    const stalled = last.status === 'pending' && Date.parse(last.created_at) < staleBefore;
    return {
      message_id: last.message_id,
      image: images.get(shown.get(last.message_id)?.id ?? '') ?? null,
      drawn_count: counts.get(last.message_id) ?? 0,
      pending: last.status === 'pending' && !stalled,
      error_code: stalled
        ? 'chat_image_stalled'
        : last.status === 'failed'
          ? (last.error_code ?? 'chat_image_failed')
          : null,
    };
  });
}
