/**
 * 状态栏格式 AI（创作者建卡、玩家工具箱）：按方向生成整栏、按方向改、帮写说明、补全说明。不扣星尘。
 * 非流式 JSON；产出过 shared 的结构与语义校验。不合格带问题清单重来，输出不完整、
 * 模型暂时不可用也重来；次数见 maxAttempts（建卡页 2 次，其余 3 次），都不行才报错（已有的状态栏不动）。
 * 调模型、模型路由与单次调用的计时记录在 creator-status-bar-call.ts。
 */
import { randomUUID } from 'node:crypto';
import {
  STATUS_BAR_LIMITS,
  StatusBarTemplateDraftSchema,
  checkStatusBarTemplate,
  type CharacterDraft,
  type StatusBarItem,
  type StatusBarTemplate,
} from '@miniapp/shared';
import {
  buildCompletePrompt,
  buildDescribePrompt,
  buildEditPrompt,
  buildGeneratePrompt,
  resolveCreatorStatusBarSystemPrompt,
  retrySuffix,
  type StatusBarAiContext,
} from './creator-status-bar-prompts.js';
import { markUnqualified, type UnqualifiedItem } from './creator-status-bar-outcome.js';
import { dedupeItemNames, normalizeStages } from './creator-status-bar-normalize.js';
import {
  CreatorStatusBarError,
  isRecord,
  maxAttempts,
  runAttempt,
  type AttemptRun,
} from './creator-status-bar-call.js';

export { CreatorStatusBarError } from './creator-status-bar-call.js';

export interface StatusBarAiResult {
  template: StatusBarTemplate;
  /** AI 为守格式做了取舍时的一句说明；没有为空串。 */
  remark: string;
}

const newId = (prefix: string) => `${prefix}-${randomUUID().slice(0, 8)}`;

/** 模型偶尔多包一层（{"template": {...}} 之类），拆掉。 */
function unwrapTemplate(raw: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(raw.sections)) return raw;
  for (const key of ['template', 'statusBar', 'status_bar', 'data']) {
    const inner = raw[key];
    if (isRecord(inner) && Array.isArray(inner.sections)) return inner;
  }
  return raw;
}

const clipChars = (value: unknown, max: number) =>
  typeof value === 'string' ? [...value.trim()].slice(0, max).join('') : value;

/** "每个___各一组"：占位说法截到上限、组数夹到范围内，不为这点小事整张作废。 */
function normalizeRepeat(repeat: unknown): unknown {
  if (!isRecord(repeat)) return null;
  const max = Number(repeat.max);
  return {
    ...repeat,
    what: clipChars(repeat.what, STATUS_BAR_LIMITS.repeatWhatChars),
    max: Number.isFinite(max)
      ? Math.min(STATUS_BAR_LIMITS.repeatMax, Math.max(1, Math.trunc(max)))
      : repeat.max,
  };
}

/**
 * 说明超过上限时在句末截断，不为多写几句整张作废（12-18 修改模式下兜底连续 5 次因此失败）。
 * 截完照常过涨跌等规则；句末太靠前（不到一半）就硬截到上限。
 */
function clipDesc(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const max = STATUS_BAR_LIMITS.descMaxChars;
  const list = [...value.trim()];
  if (list.length <= max) return value;
  const head = list.slice(0, max).join('');
  const sentences = /^[\s\S]*[。！？；!?;]/u.exec(head)?.[0] ?? '';
  return [...sentences].length >= max / 2 ? sentences : head;
}

/** 模型给的分区/项目补上 id、版本号；保留已有 id（"一句话改"要原样保留没改的项）。 */
function normalizeTemplate(input: Record<string, unknown>): unknown {
  const raw = unwrapTemplate(input);
  const sections = Array.isArray(raw.sections) ? raw.sections : [];
  return {
    version: 1,
    note: typeof raw.note === 'string' ? raw.note : '',
    sections: dedupeItemNames(
      sections.filter(isRecord).map((section) => ({
        id: typeof section.id === 'string' && section.id ? section.id : newId('s'),
        title: typeof section.title === 'string' ? section.title : '',
        repeat: normalizeRepeat(section.repeat),
        items: (Array.isArray(section.items) ? section.items : []).filter(isRecord).map((item) =>
          normalizeStages({
            ...item,
            id: typeof item.id === 'string' && item.id ? item.id : newId('i'),
            desc: clipDesc(item.desc),
          })
        ),
      }))
    ),
  };
}

/** code 给日志（固定编号），item 是没过的那一项（日志记样式、名称、说明开头），message 给模型重写和用户提示 */
type QualityIssue = UnqualifiedItem & { message: string };

/** 结构问题的路径落在某一项上（sections.0.items.3.desc）时，找出那一项 */
function itemAtPath(template: unknown, path: PropertyKey[]): UnqualifiedItem['item'] {
  const [sections, s, items, i] = path;
  if (
    sections !== 'sections' ||
    items !== 'items' ||
    typeof s !== 'number' ||
    typeof i !== 'number'
  )
    return undefined;
  const item = (template as { sections: { items: unknown[] }[] }).sections[s]?.items[i];
  return isRecord(item) ? item : undefined;
}

function templateIssues(raw: Record<string, unknown>): {
  template: StatusBarTemplate | null;
  issues: QualityIssue[];
} {
  const normalized = normalizeTemplate(raw);
  const parsed = StatusBarTemplateDraftSchema.safeParse(normalized);
  if (!parsed.success)
    return {
      template: null,
      issues: parsed.error.issues.slice(0, 8).map((issue) => ({
        // 去掉下标，同一种问题只算一条：sections.items.name:custom
        code: `${issue.path.filter((part) => typeof part === 'string').join('.')}:${issue.code}`,
        item: itemAtPath(normalized, issue.path),
        message: `${issue.path.join('.')}：${issue.message}`,
      })),
    };
  const items = new Map(
    parsed.data.sections.flatMap((section) => section.items.map((item) => [item.id, item]))
  );
  return {
    template: parsed.data,
    issues: checkStatusBarTemplate(parsed.data).map((issue) => ({
      ...issue,
      item: issue.itemId ? items.get(issue.itemId) : undefined,
    })),
  };
}

/**
 * 这次失败还要不要再试：不合格、输出不完整、模型暂时不可用（网络、超时、上游报错）都再试；
 * 只有作者已经断开、或服务没配模型密钥时立即停止。
 */
function shouldRetry(error: unknown, callerSignal?: AbortSignal): error is CreatorStatusBarError {
  return (
    error instanceof CreatorStatusBarError &&
    !callerSignal?.aborted &&
    error.message !== 'unconfigured'
  );
}

const remarkOf = (raw: Record<string, unknown>) =>
  typeof raw.remark === 'string' ? [...raw.remark.trim()].slice(0, 120).join('') : '';

/**
 * 生成或改写整栏：最多 maxAttempts 次，每次单独计时。不合格就带着问题清单重来；
 * 输出不完整、不是 JSON、模型暂时不可用也重来（保留上一次的问题清单）。
 */
async function produceTemplate(
  prompt: string,
  callerSignal: AbortSignal | undefined,
  options: Omit<AttemptRun, 'systemPrompt' | 'callerSignal'> = {}
): Promise<StatusBarAiResult> {
  const systemPrompt = await resolveCreatorStatusBarSystemPrompt(callerSignal);
  const run = { ...options, systemPrompt, callerSignal };
  let issues: string[] = [];
  let lastError = new CreatorStatusBarError('invalid_output', '生成的状态栏不合格');
  for (let attempt = 0; attempt < maxAttempts(run); attempt += 1) {
    let raw: Record<string, unknown>;
    try {
      raw = await runAttempt(run, attempt, issues.length ? prompt + retrySuffix(issues) : prompt);
    } catch (error) {
      if (!shouldRetry(error, callerSignal)) throw error;
      lastError = error;
      continue;
    }
    const result = templateIssues(raw);
    if (result.template && result.issues.length === 0)
      return { template: result.template, remark: remarkOf(raw) };
    markUnqualified(options.trace, result.template ? 'rules' : 'schema', result.issues);
    issues = result.issues.map((issue) => issue.message);
    lastError = new CreatorStatusBarError('invalid_output', issues[0] ?? '生成的状态栏不合格');
  }
  throw lastError;
}

export interface StatusBarAiOptions extends StatusBarAiContext {
  /** 运营批量指定的模型（全程走 OpenRouter）；不填按默认的主模型 + 兜底。 */
  model?: string;
  timeoutMs?: number;
  /** 想要什么样的状态栏；不填就只按角色资料来。 */
  direction?: string;
}

/**
 * 生成整栏（可带方向）。运营批量给存量卡生成时会指定模型并放宽每次的时限（长卡资料）；
 * 建卡、玩家工具箱走默认模型与时限。
 */
export function generateCreatorStatusBar(
  draft: CharacterDraft,
  callerSignal?: AbortSignal,
  options: StatusBarAiOptions = {}
): Promise<StatusBarAiResult> {
  const { model, timeoutMs, ...prompt } = options;
  return produceTemplate(buildGeneratePrompt(draft, prompt), callerSignal, {
    model,
    timeoutMs,
    audience: prompt.audience,
    trace: prompt.trace,
  });
}

/** 按方向改整栏：只改说到的，其余原样保留。 */
export function editCreatorStatusBar(
  draft: CharacterDraft,
  template: StatusBarTemplate,
  instruction: string,
  callerSignal?: AbortSignal,
  context: StatusBarAiContext = {}
): Promise<StatusBarAiResult> {
  return produceTemplate(buildEditPrompt(draft, template, instruction, context), callerSignal, {
    audience: context.audience,
    trace: context.trace,
  });
}

const singleItemIssues = (item: StatusBarItem, desc: string): QualityIssue[] =>
  checkStatusBarTemplate({
    version: 1,
    note: '',
    sections: [{ id: 's', title: '', repeat: null, items: [{ ...item, desc, init: undefined }] }],
  })
    .filter((issue) => issue.code.startsWith('DESC_'))
    .map((issue) => ({ ...issue, item: { ...item, desc } }));

/**
 * 帮写一项的说明；这一项已经写了的内容当作方向，在它基础上写完整。
 * 带上整套状态栏（有的话）作参考，避免和别的项重复。
 */
export async function describeCreatorStatusBarItem(
  draft: CharacterDraft,
  item: StatusBarItem,
  callerSignal?: AbortSignal,
  context: StatusBarAiContext & { template?: StatusBarTemplate } = {}
): Promise<string> {
  const systemPrompt = await resolveCreatorStatusBarSystemPrompt(callerSignal);
  const run = {
    systemPrompt,
    callerSignal,
    audience: context.audience,
    trace: context.trace,
  };
  const prompt = buildDescribePrompt(draft, item, context);
  let issues: string[] = [];
  let lastError = new CreatorStatusBarError('invalid_output', '这一项的说明没写好，再试一次');
  for (let attempt = 0; attempt < maxAttempts(run); attempt += 1) {
    let raw: Record<string, unknown>;
    try {
      raw = await runAttempt(run, attempt, issues.length ? prompt + retrySuffix(issues) : prompt);
    } catch (error) {
      if (!shouldRetry(error, callerSignal)) throw error;
      lastError = error;
      continue;
    }
    const desc = typeof raw.desc === 'string' ? raw.desc.trim() : '';
    const found = desc
      ? singleItemIssues(item, desc)
      : [{ code: 'desc:missing', item, message: '没有给出 desc' }];
    if (found.length === 0) return desc;
    markUnqualified(context.trace, desc ? 'rules' : 'schema', found);
    issues = found.map((issue) => issue.message);
    lastError = new CreatorStatusBarError('invalid_output', '这一项的说明没写好，再试一次');
  }
  throw lastError;
}

/** 只补全说明不合格的项；其余原样返回。 */
export async function completeCreatorStatusBar(
  draft: CharacterDraft,
  template: StatusBarTemplate,
  callerSignal?: AbortSignal,
  trace?: StatusBarAiContext['trace']
): Promise<StatusBarTemplate> {
  const systemPrompt = await resolveCreatorStatusBarSystemPrompt(callerSignal);
  const pendingIssues = () =>
    checkStatusBarTemplate(template).filter(
      (issue) => issue.code.startsWith('DESC_') && issue.itemId
    );
  const pending = () => pendingIssues().map((issue) => issue.itemId!);
  const initialPending = pending().length;
  const run: AttemptRun = { systemPrompt, callerSignal, trace };
  for (let attempt = 0; attempt < maxAttempts(run); attempt += 1) {
    const ids = pending();
    if (ids.length === 0) return template;
    let raw: Record<string, unknown>;
    try {
      raw = await runAttempt(run, attempt, buildCompletePrompt(draft, template, ids));
    } catch (error) {
      if (shouldRetry(error, callerSignal) && attempt < maxAttempts(run) - 1) continue;
      // 前几次已补上一部分就先交回；一项都没补上才报错
      if (pending().length < initialPending) return template;
      throw error;
    }
    const descs = isRecord(raw.descs) ? raw.descs : {};
    template = {
      ...template,
      sections: template.sections.map((section) => ({
        ...section,
        items: section.items.map((item) => {
          const desc = descs[item.id];
          return ids.includes(item.id) && typeof desc === 'string' && desc.trim()
            ? { ...item, desc: desc.trim() }
            : item;
        }),
      })),
    };
    const left = pendingIssues();
    if (left.length > 0) {
      const byId = new Map(
        template.sections.flatMap((section) => section.items.map((item) => [item.id, item]))
      );
      markUnqualified(
        trace,
        'rules',
        left.map((issue) => ({ code: issue.code, item: byId.get(issue.itemId!) }))
      );
    }
  }
  return template;
}
