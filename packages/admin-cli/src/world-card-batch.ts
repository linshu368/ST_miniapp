import { ADVANCED_COVER_USED, type AdminImportAdvancedCardData } from '@miniapp/shared';
import { AdminHttpError } from '@miniapp/admin-client';

export interface CardResult {
  file: string;
  data?: AdminImportAdvancedCardData;
  /** 后端给的失败原因 */
  error?: string;
}

/** 0 = 连不上或超时；401/403 登录问题；429 满了每小时上限；5xx 后端故障：后面的卡也会一样失败，先停下 */
const stopsBatch = (error: AdminHttpError) =>
  error.status === 0 || [401, 403, 429].includes(error.status) || error.status >= 500;

/**
 * 一张张导入。images 为 null 时用卡自带的封面；否则从打乱的图里依次取，图被别的卡用过就换下一张，没用上的放回去给后面的卡。
 * stopped = 中途停下的原因；停下后整批重跑即可，导过的不会再建一张。
 */
export async function importBatch(
  files: string[],
  images: string[] | null,
  send: (file: string, image: string | null) => Promise<AdminImportAdvancedCardData>,
  onResult: (result: CardResult) => void = () => {}
): Promise<{ results: CardResult[]; stopped: string | null }> {
  const left = [...(images ?? [])];
  const results: CardResult[] = [];
  const add = (result: CardResult) => {
    results.push(result);
    onResult(result);
  };
  for (const file of files) {
    for (;;) {
      const image = images ? left.shift() : null;
      if (image === undefined) return { results, stopped: '图片用完了，请加几张新图再重跑' };
      try {
        const data = await send(file, image);
        if (image && !data.cover_used) left.unshift(image);
        add({ file, data });
        break;
      } catch (error) {
        if (!(error instanceof AdminHttpError)) throw error;
        if (error.code === ADVANCED_COVER_USED) continue;
        if (image) left.unshift(image);
        if (stopsBatch(error)) return { results, stopped: error.message };
        add({ file, error: error.message });
        break;
      }
    }
  }
  return { results, stopped: null };
}

/** 北京时间今天的日期 */
export const todayBatch = (now = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai' }).format(now);
