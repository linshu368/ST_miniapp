/**
 * 状态栏 AI 产出在过校验前的两处容错：阶段多写或写错几个、项目重名。
 * 都是模型常犯、代码能确定修好的小毛病，不值得整张作废换兜底（12-18 首发因此失败 6/66）。
 */
import {
  STATUS_BAR_LIMITS,
  STATUS_NAME_FORBIDDEN,
  STATUS_STAGE_FORBIDDEN,
  parseStatusValue,
} from '@miniapp/shared';
import { isRecord } from './creator-status-bar-call.js';

type RawItem = Record<string, unknown>;
type RawSection = { title: string; repeat: unknown; items: RawItem[] };

const chars = (value: string) => [...value].length;

const isValidStage = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.trim() !== '' &&
  chars(value.trim()) <= STATUS_BAR_LIMITS.stageNameChars &&
  !STATUS_STAGE_FORBIDDEN.test(value);

/**
 * 只留格式合格、不重复的阶段名；超过上限时保留前面几个加最后一个，
 * 因为阶段从低到高排，最后一格通常是这条线的终点。合格的不到下限就原样交给校验报错。
 * 阶段变了，开局值跟着改序号；开局那一格被删掉了就不写开局值（开局值可以不给）。
 */
export function normalizeStages(item: RawItem): RawItem {
  const original: unknown = item.stages;
  if (item.style !== 'stage' || !Array.isArray(original)) return item;
  const valid = [...new Set(original.filter(isValidStage).map((stage) => stage.trim()))];
  if (valid.length < STATUS_BAR_LIMITS.stagesMin) return item;
  const max = STATUS_BAR_LIMITS.stagesMax;
  const stages = valid.length > max ? [...valid.slice(0, max - 1), valid.at(-1)!] : valid;
  const unchanged =
    stages.length === original.length && stages.every((stage, index) => stage === original[index]);
  if (unchanged) return item;
  const { init, ...rest } = item;
  if (typeof init !== 'string' || !init.trim()) return { ...rest, stages };
  const parsed = parseStatusValue(init);
  const label = parsed.kind === 'stage' ? parsed.label : init.trim();
  const step = stages.indexOf(label) + 1;
  return step > 0
    ? { ...rest, stages, init: `${label}（${step}/${stages.length}）` }
    : { ...rest, stages };
}

/** 分区标题 + 原名，比如"林晚"分区里的"好感度" → "林晚好感度"；放不下或不合法就不用 */
function prefixedName(section: RawSection, name: string): string | null {
  const title = section.title.trim();
  if (!title || isRecord(section.repeat) || STATUS_NAME_FORBIDDEN.test(title)) return null;
  const candidate = title + name;
  return chars(candidate) <= STATUS_BAR_LIMITS.nameChars ? candidate : null;
}

function numberedName(name: string, taken: Set<string>): string {
  for (let n = 2; ; n += 1) {
    const suffix = String(n);
    const candidate =
      [...name].slice(0, STATUS_BAR_LIMITS.nameChars - suffix.length).join('') + suffix;
    if (!taken.has(candidate)) return candidate;
  }
}

/**
 * 全表项目名必须唯一（状态记录员按"名称：值"写，重名就对不上是哪一项）。
 * 模型给多人卡每人各开一个分区、写同名项时最常撞上：重名的项先试"分区标题+原名"，
 * 不行就保留原名（还没被占用时）或加数字编号。只改重名的项，其余不动。
 */
export function dedupeItemNames(sections: RawSection[]): RawSection[] {
  const nameOf = (item: RawItem) => (typeof item.name === 'string' ? item.name.trim() : '');
  const counts = new Map<string, number>();
  for (const item of sections.flatMap((section) => section.items)) {
    const name = nameOf(item);
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const taken = new Set([...counts].filter(([, count]) => count === 1).map(([name]) => name));
  if (taken.size === counts.size) return sections;
  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      const name = nameOf(item);
      if (!name || (counts.get(name) ?? 0) < 2) return item;
      const prefixed = prefixedName(section, name);
      const next =
        prefixed && !taken.has(prefixed)
          ? prefixed
          : !taken.has(name)
            ? name
            : numberedName(name, taken);
      taken.add(next);
      return next === item.name ? item : { ...item, name: next };
    }),
  }));
}
