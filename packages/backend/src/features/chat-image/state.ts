/** 把一段对话的画图记录折叠成每条回复一个状态：最新一张图 + 是否在画 + 上次为什么没画出来。 */
import type { ReplyImageState } from '@miniapp/shared';
import {
  CHAT_IMAGE_STALE_SECONDS,
  type ChatImageCharge,
  type ChatImageRow,
  type ChatReplyImageRepository,
} from '../../infrastructure/repositories/ChatReplyImageRepository.js';
import { signChatImages } from './storage.js';

function billingOf(charge: ChatImageCharge | undefined) {
  const free = charge?.billing_mode === 'free_trial';
  return {
    billing_mode: free ? ('free_trial' as const) : ('paid' as const),
    free_trial_ordinal: free ? (charge?.free_trial_ordinal ?? null) : null,
    price_label: charge && !free ? `${Number(charge.charged_credits)} 星尘` : '',
  };
}

export async function toReplyImageStates(
  rows: ChatImageRow[],
  repository: Pick<ChatReplyImageRepository, 'readCharges'>
): Promise<ReplyImageState[]> {
  const latest = new Map<string, ChatImageRow>();
  const ready = new Map<string, ChatImageRow & { storage_path: string }>();
  for (const row of rows) {
    latest.set(row.message_id, row);
    if (row.status === 'ready' && row.storage_path)
      ready.set(row.message_id, { ...row, storage_path: row.storage_path });
  }
  const shown = [...ready.values()];
  const [urls, charges] = shown.length
    ? await Promise.all([
        signChatImages(shown.map((row) => row.storage_path)),
        repository.readCharges(shown.map((row) => row.id)),
      ])
    : [new Map<string, string>(), new Map<string, ChatImageCharge>()];
  const staleBefore = Date.now() - CHAT_IMAGE_STALE_SECONDS * 1000;
  return [...latest.values()].map((last) => {
    const image = ready.get(last.message_id);
    const url = image && urls.get(image.storage_path);
    const stalled = last.status === 'pending' && Date.parse(last.created_at) < staleBefore;
    return {
      message_id: last.message_id,
      image:
        image && url && image.width && image.height
          ? {
              id: image.id,
              url,
              width: image.width,
              height: image.height,
              ...billingOf(charges.get(image.id)),
            }
          : null,
      pending: last.status === 'pending' && !stalled,
      error_code: stalled
        ? 'chat_image_stalled'
        : last.status === 'failed'
          ? (last.error_code ?? 'chat_image_failed')
          : null,
    };
  });
}
