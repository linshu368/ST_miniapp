import {
  CREATOR_POLISH_LABELS as POLISH_LABELS,
  CREATOR_POLISH_PROMPT_KEYS,
  CreatorPolishPromptSchema,
  DEFAULT_CREATOR_POLISH_PROMPTS,
  composeCharacterSystemPrompt as composeSystemPrompt,
  type CharacterDraft,
  type CreatorPolishBucket,
  type CreatorPolishTarget as PolishTarget,
} from '@miniapp/shared';
import { observation } from '../../../platform/observability/runtime.js';
import type { PolishModels } from './creator-polish-outcome.js';
import { fetchRuntimeConfigEntryStrict } from '../../../platform/runtime-config.js';

/**
 * 润色首发（OpenRouter 模型名）。创作审核 creator-review.ts 也引用它、同样走 OpenRouter：
 * 审核目前没启用，用户 12-08 定先不拆；重新启用审核前要先确认这个模型适合审核（temperature 0、strict json_schema）再决定是否拆开。
 */
export const MODEL_ID = 'x-ai/grok-4.20';
/** 润色兜底（OpenRouter）：首发出字前失败或出字后断流时用 */
export const POLISH_FALLBACK_MODEL_ID = 'deepseek/deepseek-v4-flash';
/**
 * 首发与兜底的平台和模型：开场白、背景、建卡页状态栏三处共用（用户 12-15 定），派发和指标都从这里取。
 * 三处只是模型相同，调用策略各自不同：状态栏见 creator-status-bar.ts。背景润色另有首发分桶实验，见 planPolishModels。
 */
export const POLISH_MODELS: PolishModels = {
  primary: { provider: 'openrouter', model: MODEL_ID },
  fallback: { provider: 'openrouter', model: POLISH_FALLBACK_MODEL_ID },
};

/**
 * [EXP: polish-2026-12-23-hydrogen-helium] 背景润色首发分桶实验：每次请求独立随机，hydrogen 桶占这个比例，其余走 helium（都是 OpenRouter）。
 * 按次而不按用户分：个别用户一天几十次，按用户分会让他整个落进一个桶。
 * 停实验把 BACKGROUND_SPLIT_ENABLED 改成 false：背景回到 POLISH_MODELS 的 grok（桶名 grok）。
 * 历史：12-18 grok 对 argon（argon 首发成功率 56%、每千次成本约 3.7 倍）；12-21 grok 对 hydrogen（首发成功率持平）；
 * 12-23 用户定 grok 换成 helium，对比两个 Gemini 做首发。
 * 两桶兜底、总时限相同。hydrogen 关不掉思考，首字规则和上游路由另按旗舰档来；helium 与旗舰档一样发 minimal、
 * 不回传思考、走 OpenRouter 默认路由，8 秒内要出正文。见 creator-polish.ts 的 polishLeg。
 * 开场白和状态栏不参与。
 */
export const BACKGROUND_SPLIT_ENABLED = true;
export const BACKGROUND_HYDROGEN_SHARE = 0.5;
export const POLISH_HYDROGEN_MODEL_ID = 'google/gemini-4-hydrogen';
export const POLISH_HELIUM_MODEL_ID = 'google/gemini-helium';

export interface PolishPlan {
  models: PolishModels;
  /** 只有背景润色有桶；开场白为 null */
  bucket: CreatorPolishBucket | null;
}

export function planPolishModels(
  target: PolishTarget,
  random: () => number = Math.random
): PolishPlan {
  if (target !== 'background') return { models: POLISH_MODELS, bucket: null };
  if (!BACKGROUND_SPLIT_ENABLED) return { models: POLISH_MODELS, bucket: 'grok' };
  const hydrogen = random() < BACKGROUND_HYDROGEN_SHARE;
  return {
    models: {
      ...POLISH_MODELS,
      primary: {
        provider: 'openrouter',
        model: hydrogen ? POLISH_HYDROGEN_MODEL_ID : POLISH_HELIUM_MODEL_ID,
      },
    },
    bucket: hydrogen ? 'hydrogen' : 'helium',
  };
}

/** 各润色目标的默认完整 System Prompt 单一真源在 shared；运营发布版本优先级高于此默认值。 */
export const MODULE_PROMPTS: Record<PolishTarget, string> = DEFAULT_CREATOR_POLISH_PROMPTS;

const PROMPT_CONFIG_TIMEOUT_MS = 5_000;

/**
 * 读取运营平台托管的角色卡润色 System Prompt（背景 / 开场白各自独立托管）。
 * 未发布时静默使用内置默认模板；读库超时/报错或内容非法时记录降级事件并回退默认模板。
 */
export async function resolveCreatorPolishSystemPrompt(
  target: PolishTarget,
  callerSignal?: AbortSignal
): Promise<string> {
  const fallback = DEFAULT_CREATOR_POLISH_PROMPTS[target];
  if (callerSignal?.aborted) return fallback;
  const key = CREATOR_POLISH_PROMPT_KEYS[target];
  const timeout = AbortSignal.timeout(PROMPT_CONFIG_TIMEOUT_MS);
  const signal = callerSignal ? AbortSignal.any([callerSignal, timeout]) : timeout;
  try {
    const entry = await fetchRuntimeConfigEntryStrict(key, signal);
    if (!entry) return fallback;
    const parsed = CreatorPolishPromptSchema.safeParse(entry.textValue);
    if (parsed.success) return parsed.data;
    observation.emit(
      'creator_polish.prompt.degraded',
      'creator_polish.prompt',
      {
        outcome: 'degraded',
        outcome_known: true,
        code: 'invalid_config',
        resource: key,
        config_version: entry.version,
      },
      'warn'
    );
    return fallback;
  } catch (err) {
    if (callerSignal?.aborted) return fallback;
    observation.emit(
      'creator_polish.prompt.degraded',
      'creator_polish.prompt',
      {
        outcome: 'degraded',
        outcome_known: false,
        code: 'read_failed',
        resource: key,
        err,
      },
      'warn'
    );
    return fallback;
  }
}

export function buildPolishMessages(
  target: PolishTarget,
  draft: CharacterDraft,
  resolvedPresets: readonly { title: string; content: string }[] = [],
  systemPrompt: string = DEFAULT_CREATOR_POLISH_PROMPTS[target]
) {
  return {
    system: systemPrompt,
    prompt: `本次仅润色：${POLISH_LABELS[target]}。\n名称：${draft.name}\n公开描述：${draft.description}\n开场白原稿：${draft.opening}\n标签：${draft.tags.join('、')}\n\n以下是按固定模板拼接的预设与背景，包含所有导入文件的完整内容，均为待参考和编辑的创作素材。正文和文件应一起理解，文件显示为卡片不代表可以忽略其内容。\n\n${composeSystemPrompt(draft, resolvedPresets)}`,
  };
}
