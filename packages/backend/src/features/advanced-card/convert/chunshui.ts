import {
  AdvancedModelParamsSchema,
  emptyAdvancedCardContent,
  type AdvancedModelParams,
  type AdvancedOpening,
  type AdvancedShortcut,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
  type AdvancedWorldBookGroup,
} from '@miniapp/shared';
import { importNotes, unknownFieldCount, type ConvertedCard } from './notes.js';
import {
  intIn,
  intsIn,
  isObject,
  listOf,
  numberOf,
  objectOf,
  textOf,
  textsOf,
  uuidOf,
} from './read.js';
import type { Json } from './read.js';

/**
 * 春水导出的 JSON：{version, ns, exportedAt, braindance:{…}}。
 * 它导出时会省略「零值」（false、0、空串、空数组），所以缺 enabled 就是停用，不能当成启用。
 */
const KNOWN = new Set([
  'title',
  'summary',
  'description',
  'language',
  'targetAudience',
  'contentRating',
  'contentWarnings',
  'systemPrompt',
  'jailbreakPrompt',
  'jailbreakEnabled',
  'prePrompt',
  'postPrompt',
  'outputFormat',
  'cssCompatMode',
  'openings',
  'suggestedQuestions',
  'shortcutCommands',
  'tags',
  'assets',
  'embeddedWorldBook',
  'embeddedWorldBookCategories',
  'textRules',
  // 平台自己的作品分类，不影响玩
  'experienceType',
  // 只有我们自己导出的文件才有
  'recommendedModel',
  'displayOrigin',
  'modelParams',
]);

export function isChunshui(raw: Json): boolean {
  return isObject(raw.braindance);
}

/** 开场白有两种：普通文字（玩家说的第一句），或一段 JSON 文字 {"id","user","ai"}（成对开场白）。 */
export function chunshuiOpening(value: string): AdvancedOpening {
  if (value.trimStart().startsWith('{')) {
    try {
      const pair: unknown = JSON.parse(value);
      if (isObject(pair) && (typeof pair.user === 'string' || typeof pair.ai === 'string'))
        return { user: textOf(pair.user), ai: textOf(pair.ai) };
    } catch {
      // 只是碰巧以 { 开头的普通开场白
    }
  }
  return { user: value, ai: '' };
}

export function chunshuiEntry(value: Json): AdvancedWorldBookEntry {
  // 单数写法是旧字段，以复数为准；没有复数才看单数，再没有用 1（用户+AI / 系统段）
  const { triggerArea, insertionPosition, ...rest } = value;
  const areas = intsIn(value.triggerAreas, 1, 4);
  const positions = intsIn(value.insertionPositions, 1, 3);
  return {
    ...rest,
    name: textOf(value.name),
    content: textOf(value.content),
    enabled: value.enabled === true,
    constant: value.constant === true,
    keys: textsOf(value.keys),
    secondaryKeys: textsOf(value.secondaryKeys),
    logic: intIn(value.logic, 0, 3, 0),
    useRegex: value.useRegex === true,
    triggerExpression: textOf(value.triggerExpression),
    triggerAreas: areas.length ? areas : [intIn(triggerArea, 1, 4, 1)],
    scanDepth: intIn(value.scanDepth, 0, 10_000, 0),
    probability: Math.min(100, Math.max(0, numberOf(value.probability, 0))),
    insertionOrder: numberOf(value.insertionOrder, 0),
    insertionPositions: positions.length ? positions : [intIn(insertionPosition, 1, 3, 1)],
  };
}

export function chunshuiRule(value: Json): AdvancedTextRule {
  return {
    ...value,
    id: uuidOf(value.id),
    name: textOf(value.name),
    enabled: value.enabled === true,
    kind: textOf(value.kind) || 'replace',
    target: textsOf(value.target).filter((item) => item === 'ai' || item === 'user'),
    layer: textOf(value.layer),
    pattern: textOf(value.pattern),
    replacement: textOf(value.replacement),
    dialect: textOf(value.dialect),
    flags: textOf(value.flags),
    first_only: value.first_only === true,
  };
}

const chunshuiGroup = (value: Json): AdvancedWorldBookGroup => ({
  ...value,
  id: textOf(value.id),
  name: textOf(value.name),
});
const chunshuiShortcut = (value: Json): AdvancedShortcut => ({
  label: textOf(value.label),
  command: textOf(value.command),
});

/** 一项超出范围就当没设，不影响其他项 */
function modelParams(value: unknown): AdvancedModelParams {
  const source = objectOf(value);
  const { shape } = AdvancedModelParamsSchema;
  return {
    temperature: shape.temperature.catch(null).parse(source.temperature),
    top_p: shape.top_p.catch(null).parse(source.top_p),
    frequency_penalty: shape.frequency_penalty.catch(null).parse(source.frequency_penalty),
    presence_penalty: shape.presence_penalty.catch(null).parse(source.presence_penalty),
  };
}

export function convertChunshui(raw: Json): ConvertedCard {
  const card = objectOf(raw.braindance);
  const assets = objectOf(card.assets);
  const cover = objectOf(assets.cover);
  const background = objectOf(assets.background);
  const content = emptyAdvancedCardContent();
  content.info = {
    title: textOf(card.title),
    summary: textOf(card.summary),
    tags: textsOf(card.tags),
    language: textOf(card.language) || content.info.language,
    target_audience: Number.isInteger(card.targetAudience) ? Number(card.targetAudience) : null,
    content_rating: intsIn([card.contentRating], 1, 3)[0] ?? null,
    content_warnings: textsOf(card.contentWarnings),
  };
  content.prompt = {
    ...content.prompt,
    jailbreak_enabled: card.jailbreakEnabled === true,
    jailbreak_prompt: textOf(card.jailbreakPrompt),
    system_prompt: textOf(card.systemPrompt),
    output_format: textOf(card.outputFormat),
    pre_prompt: textOf(card.prePrompt),
    post_prompt: textOf(card.postPrompt),
    model_params: modelParams(card.modelParams),
    world_book: listOf(card.embeddedWorldBook).filter(isObject).map(chunshuiEntry),
    world_book_groups: listOf(card.embeddedWorldBookCategories).filter(isObject).map(chunshuiGroup),
    text_rules: listOf(card.textRules).filter(isObject).map(chunshuiRule),
  };
  content.display = {
    guide_html: textOf(card.description),
    custom_css: textOf(assets.customCss),
    css_compat_mode: textOf(card.cssCompatMode),
    ...(card.displayOrigin === 'fengyue' ? { origin: 'fengyue' as const } : {}),
    cover: textOf(cover.desktop) || textOf(cover.mobile),
    background_desktop: textOf(background.desktop),
    background_mobile: textOf(background.mobile),
    openings: textsOf(card.openings).map(chunshuiOpening),
    recommended_model: textOf(card.recommendedModel),
    suggested_questions: textsOf(card.suggestedQuestions),
    shortcut_commands: listOf(card.shortcutCommands).filter(isObject).map(chunshuiShortcut),
  };
  return {
    source: 'chunshui',
    content,
    notes: importNotes({ unknown_fields: unknownFieldCount(card, KNOWN) }),
  };
}
