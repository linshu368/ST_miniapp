import {
  ADVANCED_CARD_LIMITS,
  ADVANCED_IMPORT_TOO_LARGE,
  ADVANCED_IMPORT_UNRECOGNIZED,
  AdvancedCardContentSchema,
} from '@miniapp/shared';
import { convertChunshui, isChunshui } from './chunshui.js';
import { convertFengyue, isFengyue } from './fengyue.js';
import type { ConvertedCard } from './notes.js';
import { convertOtherPlatform, isOtherPlatform } from './other.js';
import type { Json } from './read.js';
import { convertTavern, isTavern } from './tavern.js';

export type { ConvertedCard } from './notes.js';
export { storableJson } from './read.js';

const importError = (code: string, message: string) => Object.assign(new Error(message), { code });

/** 识别来源并转成统一内容；认不出或超限直接拒绝，绝不截断作者内容。raw 须先过 storableJson。 */
export function convertCard(raw: Json): ConvertedCard {
  const converted = isChunshui(raw)
    ? convertChunshui(raw)
    : isFengyue(raw)
      ? convertFengyue(raw)
      : isOtherPlatform(raw)
        ? convertOtherPlatform(raw)
        : isTavern(raw)
          ? convertTavern(raw)
          : null;
  if (!converted) throw importError(ADVANCED_IMPORT_UNRECOGNIZED, 'unrecognized card file');
  assertContentSize(converted.content);
  const checked = AdvancedCardContentSchema.safeParse(converted.content);
  // 结构是我们自己拼的，过不了只可能是某一项超限
  if (!checked.success) throw importError(ADVANCED_IMPORT_TOO_LARGE, 'card content over limit');
  return { ...converted, content: checked.data };
}

export function assertContentSize(content: ConvertedCard['content']): void {
  if (JSON.stringify(content).length > ADVANCED_CARD_LIMITS.contentChars)
    throw importError(ADVANCED_IMPORT_TOO_LARGE, 'card content over limit');
}
