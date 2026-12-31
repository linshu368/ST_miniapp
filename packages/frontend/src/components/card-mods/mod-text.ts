import {
  cardModChars,
  type CardModContentFilter,
  type CardModFacts,
  type CardModField,
  type CardModItem,
  type CardModScope,
  type CardModSort,
} from '@miniapp/shared';

export const formatCount = (value: number) =>
  value >= 10_000
    ? `${(value / 10_000).toFixed(1).replace('.0', '')} 万`
    : value.toLocaleString('en-US');

export const SCOPE_NAME: Record<CardModScope, string> = {
  session: '本对话',
  character: '本作品',
  global: '全局',
};
export const scopeNote = (scope: CardModScope, cardTitle: string) =>
  ({
    session: '只在这段对话里',
    character: `《${cardTitle}》的所有对话`,
    global: '所有大世界卡的对话',
  })[scope];

export const FIELD_NAME: Record<CardModField, string> = {
  custom_css: 'CSS',
  background_desktop: '桌面背景',
  background_mobile: '移动背景',
  model_params: '模型参数',
  system_prompt: '系统提示词',
  pre_prompt: '前置提示词',
  post_prompt: '后置提示词',
  world_book: '世界书',
  text_rules: '文本规则',
};

export const SORT_NAME: Record<CardModSort, string> = {
  score: '综合排序',
  newest: '最新',
  used: '最热',
  kept: '在用率',
  size: '内容量',
};
export const CONTENT_NAME: Record<CardModContentFilter, string> = {
  world_book: '世界书',
  model_params: '参数',
  custom_css: 'CSS',
  background: '背景',
  text_rules: '文本规则',
};

/** 新建时先起好的名字，同一天做几个也分得开 */
export function newModTitle(taken: string[], now = new Date()): string {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  const title = `自定义 MOD - ${day}`;
  let at = 1;
  while (taken.includes(at === 1 ? title : `${title} (${at})`)) at += 1;
  return at === 1 ? title : `${title} (${at})`;
}

export const modTitle = (title: string) => title.trim() || '未命名';

/** 一行说清这个 MOD 有多大、改哪里 */
export function modMeta(facts: CardModFacts): string {
  const chars = cardModChars(facts);
  const look = facts.has_css || facts.has_background_desktop || facts.has_background_mobile;
  return [
    chars ? `${formatCount(chars)} 字` : '不占字数',
    facts.world_book_count ? `世界书 ${facts.world_book_count} 条` : '',
    facts.text_rule_count ? `规则 ${facts.text_rule_count} 条` : '',
    look ? '改外观' : '',
    facts.has_model_params ? '改参数' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export const modStateName = ({ state, visibility }: Pick<CardModItem, 'state' | 'visibility'>) =>
  state === 'draft' ? '草稿' : visibility === 'public' ? '公开' : '私有';

export function matchesSearch(item: CardModItem, search: string): boolean {
  const word = search.trim().toLowerCase();
  return (
    !word ||
    [item.title, item.author_name, item.summary, ...item.tags]
      .join(' ')
      .toLowerCase()
      .includes(word)
  );
}
