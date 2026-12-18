import {
  serializeScopedCss,
  validateCompiledArtifact,
  applyTextPostprocess,
  LEGACY_RICH_REPLY_CSS,
  RICH_REPLY_BODY_RULE_ID,
  type CompiledTextPostprocessArtifact,
} from '@miniapp/shared';

import { isSafeCss } from './css-safety';
import { RICH_REPLY_BODY_SCOPE_ID, ruleScopeClass } from './scope-class';
import { originalPostprocess, type WorkerRequest, type WorkerResponse } from './worker-protocol';

// Worker 进程内按 JSON 签名缓存已校验通过的 artifact（通常仅 1-3 个版本），避免每条消息重复跑两遍 schema 校验。
const VALIDATED_ARTIFACT_CACHE_MAX = 8;
const validatedArtifactCache = new Map<string, CompiledTextPostprocessArtifact | null>();

function getValidatedArtifact(artifact: unknown): CompiledTextPostprocessArtifact | null {
  let key: string | null = null;
  try {
    key = JSON.stringify(artifact);
  } catch {
    key = null;
  }
  if (key !== null && validatedArtifactCache.has(key)) {
    return validatedArtifactCache.get(key) ?? null;
  }
  const validated = validateCompiledArtifact(artifact);
  const result = validated.ok ? validated.artifact : null;
  if (key !== null) {
    if (validatedArtifactCache.size >= VALIDATED_ARTIFACT_CACHE_MAX) {
      const oldest = validatedArtifactCache.keys().next().value;
      if (oldest !== undefined) validatedArtifactCache.delete(oldest);
    }
    validatedArtifactCache.set(key, result);
  }
  return result;
}

/** Worker 入口实际调用的处理函数。主线程不直接跑规则。 */
export function buildWorkerResponse(request: WorkerRequest): WorkerResponse {
  try {
    const validatedArtifact = getValidatedArtifact(request.artifact);
    const result = applyTextPostprocess({
      text: request.content,
      artifact: validatedArtifact ?? request.artifact,
      clock: () => Date.now(),
      deadlineAt: request.deadlineAt,
    });
    if (result.status !== 'applied') {
      return {
        type: 'result',
        jobId: request.jobId,
        generation: request.generation,
        result,
        css: '',
      };
    }
    const css = scopedCss(request, validatedArtifact);
    if (css === null) {
      return {
        type: 'result',
        jobId: request.jobId,
        generation: request.generation,
        result: originalPostprocess(request.content, 'CSS_REJECTED'),
        css: '',
      };
    }
    return { type: 'result', jobId: request.jobId, generation: request.generation, result, css };
  } catch {
    return {
      type: 'result',
      jobId: request.jobId,
      generation: request.generation,
      result: originalPostprocess(request.content, 'WORKER_EXCEPTION'),
      css: '',
    };
  }
}

function scopedCss(
  request: WorkerRequest,
  cachedArtifact: CompiledTextPostprocessArtifact | null
): string | null {
  const artifact = cachedArtifact ?? getValidatedArtifact(request.artifact);
  if (!artifact) return null;
  try {
    const css = artifact.rules
      // 「正文」样式作用于整条回复，停用时必须不输出；其他规则沿用原有行为。
      .filter(
        (rule) => rule.css.length > 0 && (rule.id !== RICH_REPLY_BODY_RULE_ID || rule.enabled)
      )
      .map((rule) =>
        serializeScopedCss(
          rule.css,
          ruleScopeClass(request.messageKey, richReplyScopeRuleId(rule.id)),
          // 正文 scope 在回复根节点上，只命中直接子级，避免影响卡片内部段落。
          rule.id === RICH_REPLY_BODY_RULE_ID ? 'child' : 'descendant'
        )
      )
      .join('\n');
    const withCompatibility =
      artifact.rich_reply_protocol?.version === 1 ? `${LEGACY_RICH_REPLY_CSS}\n${css}` : css;
    return isSafeCss(withCompatibility) ? withCompatibility : null;
  } catch {
    return null;
  }
}

/**
 * The fixed protocol emits stable internal slot ids while Admin owns the source rules.
 * 「正文」没有片段，它的 scope 挂在整条回复的根节点上（见 ReplyRenderer）。
 */
export function richReplyScopeRuleId(ruleId: string): string {
  switch (ruleId) {
    case 'choice':
      return 'rich-reply-choices';
    case 'status':
      return 'rich-reply-status';
    case 'memory':
      return 'rich-reply-memory';
    case 'dialogue':
      return 'rich-reply-dialogue';
    case RICH_REPLY_BODY_RULE_ID:
      return RICH_REPLY_BODY_SCOPE_ID;
    default:
      return ruleId;
  }
}
