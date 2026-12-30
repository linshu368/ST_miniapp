import {
  getProviderModelDirectory,
  getCachedSurplusModelDirectory,
} from '../../../platform/model-provider-directory.js';

export interface SurplusReasoningResolution {
  /** 按「思考开关打开」算出的参数，仅用于记录；实际请求按当轮开关用 surplusReasoningBody 生成 */
  parameters: Record<string, unknown>;
  supportedParameters: string[];
  requestedEnabled: boolean;
  control: 'effort' | 'unavailable';
  reason: 'effort_mapped' | 'unsupported' | 'directory_unavailable';
}

/**
 * 有的上游供应商接口很严，不认识的字段直接 400（2026-11-12 实测 Surplus 把 GLM 5.2 派给 mistral 时
 * 带 reasoning 返回 400「Extra inputs are not permitted」）。2026-11-27 复测：Surplus 已替 mistral 改写参数
 * （响应头 X-SI-Adapted-Params 含 reasoning），1017 与 GLM 5.2 钉 mistral 时 none → 0 思考 token、
 * medium 照常思考，都是 200，所以不再写死名单。
 * Surplus 的 supported_parameters 按模型给、不分供应商，所以这里按供应商记：碰到一次拒绝就记
 * REJECTION_TTL_MS，期间发给它的请求都不带思考参数。
 */
const REJECTION_TTL_MS = 6 * 60 * 60 * 1000;
const rejectedUntil = new Map<string, number>();

export function surplusReasoningAccepted(provider: string | undefined, now = Date.now()): boolean {
  if (!provider) return true;
  const until = rejectedUntil.get(provider);
  return until === undefined || until <= now;
}

/** 400 且错误里点名 reasoning 是多余 / 不认识的字段 */
export function isSurplusReasoningRejection(status: number, text: string): boolean {
  return (
    status === 400 &&
    /reasoning/i.test(text) &&
    /extra_forbidden|not permitted|unrecognized|unknown (?:field|parameter|argument)|not allowed|unsupported/i.test(
      text
    )
  );
}

export function noteSurplusReasoningRejected(provider: string, now = Date.now()): void {
  rejectedUntil.set(provider, now + REJECTION_TTL_MS);
}

/** 读 400 响应的副本（不动原响应），是「不认 reasoning」就记下这家供应商。 */
export async function learnSurplusReasoningRejection(
  response: Response,
  provider: string | undefined
): Promise<void> {
  if (!provider || response.status !== 400) return;
  const text = await response
    .clone()
    .text()
    .catch(() => '');
  if (isSurplusReasoningRejection(response.status, text)) noteSurplusReasoningRejected(provider);
}

export function clearSurplusReasoningRejections(): void {
  rejectedUntil.clear();
}

/**
 * 不管用户开关、一律按「关」发思考强度的模型（Surplus 模型 id）。
 * 2026-12-09 实测 zai 上的 glm-5.3：思考只有开 / 关两档。medium 被 Surplus 改写成 high，先想
 * 3400～4000+ token，正文 52～84 秒才出来，长篇回复会撞上单轮 110 秒上限被切断、救不回来
 * （过去 24h 超过 100 秒的调用全是 high）；none / low / 限思考预算都只想约 25 token，没有中间档。
 */
const SURPLUS_REASONING_FORCED_OFF = new Set(['glm-5.3']);

/**
 * 开关关着时不发 none、改发这里的强度的模型（Surplus 模型 id）。
 * gemini-4-hydrogen 关不掉思考（Surplus 标 mandatory，最低档 low）：发 none 照样想约 260 token，
 * 只是不回传思考摘要，正文要 10 秒以后才出来、必输给兜底；发 low 则思考摘要分段流出，
 * 配合 alwaysRevealsReasoning 算首字（2026-12-22 锁定 venice 用真实对话回放 37 次实测）。
 * gemini-helium 同样关不掉，最低档 minimal：发 none 会被 venice、openrouter 卖家直接 400
 * （request_rejected）；发 minimal 约 3/4 的调用不思考，正文首字 P50 4.4 秒（2026-12-25 回放 52 次）。
 */
const SURPLUS_REASONING_OFF_EFFORT: Readonly<Record<string, string>> = {
  'gemini-4-hydrogen': 'low',
  'gemini-helium': 'minimal',
};

/** 这次发给 Surplus 的思考开关：用户开关，被 SURPLUS_REASONING_FORCED_OFF 覆盖 */
export function surplusThinkingEnabled(modelId: string, userEnabled: boolean): boolean {
  return userEnabled && !SURPLUS_REASONING_FORCED_OFF.has(modelId);
}

/**
 * 思考关着时，在最后一条用户消息末尾补一句「别先想」的模型（Surplus 模型 id）。只进发给上游的请求，不落库。
 * gemini-helium 的最低档 minimal 仍有近一半调用在后台想几百到上千 token，venice 又不回传思考：用户干等，
 * 首字 P50 从 3.8 秒拖到 6.8 秒，六成会触发兜底（2026-12-30 查 7 天线上数据）。旗舰档不放长窗口
 * （用户定），改 low 则正文首字要 8 秒，思考预算设 0 / 128 反而想得更多。
 * 补这句话后，同一批真实对话的后台思考从 21/44 降到 1/44，回复长度不变（锁定 venice 回放）。
 */
const SURPLUS_DIRECT_OUTPUT_HINT: Readonly<Record<string, string>> = {
  'gemini-helium': '直接输出正文，不要预先分析、规划或推理。',
};

export function withDirectOutputHint<T extends { role: string; content: string }>(
  messages: T[],
  modelId: string,
  userThinkingEnabled: boolean
): T[] {
  const hint = SURPLUS_DIRECT_OUTPUT_HINT[modelId];
  if (!hint || surplusThinkingEnabled(modelId, userThinkingEnabled)) return messages;
  const last = messages.map((message) => message.role).lastIndexOf('user');
  return messages.map((message, index) =>
    index === last ? { ...message, content: `${message.content}\n\n${hint}` } : message
  );
}

/**
 * 深度思考开关 → Surplus 的思考强度（官方 Reasoning Controls：按 supported_parameters 选写法，
 * `reasoning` 是 `{ effort }` 对象，`reasoning_effort` 是顶层字符串；没声明的由 Surplus 自动去掉）。
 *
 * 取值来自 2026-11-12 对畅聊在架模型的实测（钉住在用的供应商、带 85% 折扣底线）：
 * - 开 = medium：Gemini 3 Flash Preview / 3.8 Flash 会吐出思考过程（不传时是默默思考，首字 6～30 秒）；
 * - 关 = none：同样两个模型不再思考，首字降到 1.5～4 秒；
 * - DeepSeek V4 Pro、GLM 5 / 5.2 不管怎么传都会思考并返回过程，参数被接受但不起作用；
 * - 所有被测供应商都接受 medium / none，没有报错。`{ enabled: false }` 在部分模型上无效，所以不用它。
 */
export function surplusReasoningBody(
  resolution: SurplusReasoningResolution | undefined,
  enabled: boolean,
  /** 钉住 / 优先的上游供应商；运行中学到不认 reasoning 的不发 */
  provider?: string,
  /** Surplus 模型 id；只用来查 SURPLUS_REASONING_OFF_EFFORT */
  modelId?: string
): Record<string, unknown> {
  if (!resolution || resolution.control === 'unavailable') return {};
  if (!surplusReasoningAccepted(provider)) return {};
  const effort = enabled
    ? 'medium'
    : ((modelId && SURPLUS_REASONING_OFF_EFFORT[modelId]) ?? 'none');
  const supported = resolution.supportedParameters;
  // 目录拿不到时也发对象写法：模型不支持的话 Surplus 会自己去掉（响应头 X-SI-Adapted-Params）
  if (supported.length === 0 || supported.includes('reasoning')) return { reasoning: { effort } };
  if (supported.includes('reasoning_effort')) return { reasoning_effort: effort };
  return {};
}

function resolution(
  supportedParameters: string[],
  enabled: boolean,
  reason: SurplusReasoningResolution['reason']
): SurplusReasoningResolution {
  const base: SurplusReasoningResolution = {
    parameters: {},
    supportedParameters,
    requestedEnabled: enabled,
    control: reason === 'unsupported' ? 'unavailable' : 'effort',
    reason,
  };
  return { ...base, parameters: surplusReasoningBody(base, enabled) };
}

/** 读模型目录，判断这个模型声明了哪种思考参数；目录拿不到不影响生成。 */
export async function getSurplusReasoningParameters(
  modelId: string,
  enabled: boolean,
  options: { cachedOnly?: boolean } = {}
): Promise<SurplusReasoningResolution> {
  try {
    const directory = options.cachedOnly
      ? getCachedSurplusModelDirectory()
      : await getProviderModelDirectory('surplus');
    if (!directory) return resolution([], enabled, 'directory_unavailable');
    const supportedParameters =
      directory.models.find((model) => model.id === modelId)?.supported_parameters ?? [];
    const declaresReasoning = supportedParameters.some(
      (name) => name === 'reasoning' || name === 'reasoning_effort'
    );
    return resolution(
      supportedParameters,
      enabled,
      declaresReasoning ? 'effort_mapped' : 'unsupported'
    );
  } catch {
    return resolution([], enabled, 'directory_unavailable');
  }
}
