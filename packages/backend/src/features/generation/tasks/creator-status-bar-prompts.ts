/**
 * 状态栏 AI 的提示词（创作者建卡、玩家工具箱共用）：按方向生成 / 帮写说明 / 补全说明 / 按方向改。
 * 样式与参数规则和 shared 的 status-bar/schema.ts、spec.ts 一致；产出仍要过同一套结构与语义校验。
 *
 * "方向"是作者或玩家自己写的要求，优先级最高：要什么做什么，不评判、不降尺度；AI 唯一要守的是格式。
 * 守不住时用最接近的样式落地，并在 remark 里一句话说明取舍，前端原样转告。
 */
import {
  CREATOR_STATUS_BAR_PROMPT_KEY,
  CreatorStatusBarPromptSchema,
  DEFAULT_CREATOR_STATUS_BAR_PROMPT,
  STATUS_BAR_EXAMPLES,
  STATUS_BAR_LIMITS,
  composeCharacterSystemPrompt,
  type CharacterDraft,
  type StatusBarItem,
  type StatusBarTemplate,
} from '@miniapp/shared';
import { observation } from '../../../platform/observability/runtime.js';
import type { StatusBarAiTrace } from './creator-status-bar-outcome.js';
import { fetchRuntimeConfigEntryStrict } from '../../../platform/runtime-config.js';

/** 默认系统提示词单一真源在 shared；运营发布版本优先级高于此默认值。 */
export const CREATOR_STATUS_BAR_SYSTEM = DEFAULT_CREATOR_STATUS_BAR_PROMPT;

const PROMPT_CONFIG_TIMEOUT_MS = 5_000;

/**
 * 读取运营平台托管的状态栏 AI System Prompt（creator_status_bar_prompt）。
 * 未发布时静默使用内置默认模板；读库超时/报错或内容非法时记录降级事件并回退默认模板。
 */
export async function resolveCreatorStatusBarSystemPrompt(
  callerSignal?: AbortSignal
): Promise<string> {
  if (callerSignal?.aborted) return DEFAULT_CREATOR_STATUS_BAR_PROMPT;
  const timeout = AbortSignal.timeout(PROMPT_CONFIG_TIMEOUT_MS);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
  try {
    const entry = await fetchRuntimeConfigEntryStrict(CREATOR_STATUS_BAR_PROMPT_KEY, signal);
    if (!entry) return DEFAULT_CREATOR_STATUS_BAR_PROMPT;
    const parsed = CreatorStatusBarPromptSchema.safeParse(entry.textValue);
    if (parsed.success) return parsed.data;
    observation.emit(
      'creator_status_bar.prompt.degraded',
      'creator_status_bar.prompt',
      {
        outcome: 'degraded',
        outcome_known: true,
        code: 'invalid_config',
        config_version: entry.version,
      },
      'warn'
    );
    return DEFAULT_CREATOR_STATUS_BAR_PROMPT;
  } catch (err) {
    if (callerSignal?.aborted) return DEFAULT_CREATOR_STATUS_BAR_PROMPT;
    observation.emit(
      'creator_status_bar.prompt.degraded',
      'creator_status_bar.prompt',
      {
        outcome: 'degraded',
        outcome_known: false,
        code: 'read_failed',
        err,
      },
      'warn'
    );
    return DEFAULT_CREATOR_STATUS_BAR_PROMPT;
  }
}

const EXAMPLE = (() => {
  const example = STATUS_BAR_EXAMPLES.find((item) => item.id === 'desire')?.template;
  if (!example) return '';
  const strip = (template: StatusBarTemplate) => ({
    note: template.note,
    sections: template.sections.map(({ title, repeat, items }) => ({
      title,
      repeat,
      items: items.map(({ id: _id, ...item }) => item),
    })),
  });
  return JSON.stringify(strip(example));
})();

const clip = (text: string, max: number) => {
  const list = [...text.trim()];
  return list.length <= max ? list.join('') : list.slice(0, max).join('') + '……';
};

/** 预设与背景（含卡的 system prompt）最多给多少字：生成、改、帮写、补全一致。 */
const BACKGROUND_CHARS = 12_000;
const PLAYER_SETTING_CHARS = 3_000;

/** 谁在用、以及玩家这边的额外设定（玩家侧有就带上）。 */
export interface StatusBarAiContext {
  audience?: StatusBarAudience;
  /** 玩家在这张卡上用的主角人设 */
  persona?: string;
  /** 玩家给这张卡加的补充设定 */
  notes?: string;
  /** 传了就把每次调模型的结局记进来（监控用） */
  trace?: StatusBarAiTrace;
}

function material(draft: CharacterDraft, context: StatusBarAiContext = {}): string {
  const lines = [
    `名称：${draft.name}`,
    `公开描述：${clip(draft.description, 1000)}`,
    `开场白：${clip(draft.opening, 3000)}`,
    `标签：${draft.tags.join('、')}`,
    `预设与背景：\n${clip(composeCharacterSystemPrompt(draft), BACKGROUND_CHARS)}`,
  ];
  if (context.persona?.trim())
    lines.push(
      `玩家的主角人设（状态栏里的"我"、主角，就是玩家扮演的这个人）：\n${clip(context.persona, PLAYER_SETTING_CHARS)}`
    );
  if (context.notes?.trim())
    lines.push(
      `玩家的补充设定（玩家给这张卡加的设定，和上面的资料冲突时以它为准）：\n${clip(context.notes, PLAYER_SETTING_CHARS)}`
    );
  return lines.join('\n');
}

const SHAPE =
  '输出格式：{"note": "...", "sections": [{"title": "", "repeat": null, "items": [{"name": "...", "style": "bar", "max": 100, "desc": "...", "init": "30/100"}]}], "remark": ""}';

/** 谁在用：作者给整张卡设计；玩家只给自己改（只有自己看得到），对内容有绝对决定权。 */
export type StatusBarAudience = 'creator' | 'player';

const WHO: Record<StatusBarAudience, string> = {
  creator: '这是作者在建卡，状态栏会给这张卡的所有玩家用。',
  player:
    '这是玩家给自己改的状态栏：只有玩家自己看得到，只对玩家和这张卡生效，不影响作者和别的玩家。玩家对内容有绝对决定权，玩家的方向就是最终要求，作者原来的设计只是起点。',
};

/** 方向原文单独成块、放在角色资料前面，和资料分开。 */
const directionBlock = (direction: string | undefined, label: string) =>
  direction?.trim() ? `\n\n【${label}】\n${direction.trim()}` : '';

/**
 * 建卡页生成整栏时放在最后：Grok 4.20 遇到多人卡爱给每人各开一个分区、写同名的项，
 * 撞上"项目不能重名"和分区上限，三次都过不了校验。
 */
const MULTI_PERSON_HINT = `\n\n注意：多个人物要看同样的项时，只写一个带 repeat 的分区（每人一组），不要给每个人各开一个分区；项目名全表不能重复，分区最多 ${STATUS_BAR_LIMITS.sections} 个。`;

export function buildGeneratePrompt(
  draft: CharacterDraft,
  options: StatusBarAiContext & { direction?: string } = {}
): string {
  const audience = options.audience ?? 'creator';
  const task = options.direction?.trim()
    ? '按下面的方向设计这张卡的状态栏：方向里要的全部做到，没说到的再按角色资料补。'
    : '根据下面的角色资料，设计这张卡的状态栏。';
  return `${WHO[audience]}${task}\n${SHAPE}\n\n一个写得好的参考（只看写法，别照抄内容）：\n${EXAMPLE}${directionBlock(options.direction, audience === 'player' ? '玩家的方向' : '作者的方向')}\n\n【角色资料】\n${material(draft, options)}${audience === 'creator' ? MULTI_PERSON_HINT : ''}`;
}

export function buildDescribePrompt(
  draft: CharacterDraft,
  item: StatusBarItem,
  context: StatusBarAiContext & { template?: StatusBarTemplate } = {}
): string {
  const audience = context.audience ?? 'creator';
  const { id: _id, desc, init: _init, ...spec } = item;
  const others = context.template
    ? `\n整套状态栏（只作参考：这一项别和其他项重复，口径和其他项一致）：${JSON.stringify(context.template)}`
    : '';
  const draftDesc = desc.trim();
  const task = draftDesc
    ? '对方已经给这一项写了草稿（下面的方向）。在这个方向上把说明写完整：他定下的意思、数值、规则一个字都别改掉，只补上缺的层次，按三层写，60–150 字。'
    : '只为下面这一项写说明（desc），按三层写，60–150 字。';
  return `${WHO[audience]}${task}输出 {"desc": "..."}。\n这一项：${JSON.stringify(spec)}${others}${directionBlock(draftDesc, '这一项的草稿')}\n\n【角色资料】\n${material(draft, context)}`;
}

export function buildCompletePrompt(
  draft: CharacterDraft,
  template: StatusBarTemplate,
  ids: string[]
): string {
  return `下面这套状态栏里，有几项的说明还没写好。只为 ids 里的项重写说明，按三层写，60–150 字；不要改名称、样式和其他项；已经写了一部分的，保留原意往下补。输出 {"descs": {"<id>": "..."}}。\nids：${JSON.stringify(ids)}\n状态栏：${JSON.stringify(template)}\n\n【角色资料】\n${material(draft)}`;
}

export function buildEditPrompt(
  draft: CharacterDraft,
  template: StatusBarTemplate,
  instruction: string,
  context: StatusBarAiContext = {}
): string {
  const audience = context.audience ?? 'creator';
  return `${WHO[audience]}按下面的方向修改当前状态栏，输出修改后的完整状态栏。只改方向里说到的；没说到的项连同 id、名称、样式、参数、说明、开局值原样保留，顺序也别动；新加的项不用写 id。改了样式或规则的项，说明和开局值要跟着改对。\n${SHAPE}\n当前状态栏：${JSON.stringify(template)}${directionBlock(instruction, audience === 'player' ? '玩家的方向' : '作者的方向')}\n\n【角色资料】\n${material(draft, context)}`;
}

export function retrySuffix(issues: string[]): string {
  return `\n\n上一次输出有这些问题，请改正后重新输出完整 JSON：\n${issues.map((issue) => `- ${issue}`).join('\n')}`;
}
