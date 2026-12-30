import {
  LLM_PROVIDER_CAPABILITIES,
  isRelayProvider,
  type OpenRouterProviderPreferences,
} from '@miniapp/shared';
import { applyPromptCaching, type UpstreamMessage } from './prompt-caching.js';
import { withDirectOutputHint } from './providers/surplus-reasoning.js';
import { alwaysRevealsReasoning, revealsReasoning } from './reasoning-display.js';
import type { GenerationRequest, ResolvedModel } from './types.js';

/**
 * packy 的 grok 系列关不掉思考（reasoning_effort=none 会被上游拒绝，其他写法实测无效），
 * 只能调强度：默认 low，用户在聊天里手动点开深度思考才给 medium（2026-12-15 实测，见 docs/relay-providers.md）。
 * 仅限 grok：packy 上其他模型未验证过这个参数，不带。
 */
function packyGrokReasoningEffort(request: GenerationRequest): 'low' | 'medium' | null {
  const { provider, providerModelId } = request.model;
  if (provider !== 'packy' || !providerModelId.toLowerCase().startsWith('grok')) return null;
  return request.thinkingEnabled === true ? 'medium' : 'low';
}

/**
 * OpenRouter 的 gemini-4 系列不许关思考：enabled=false / effort=none 一律 400「Reasoning is mandatory」
 * （2026-12-17 实测四个型号），所以不能走下面通用的 enabled 开关，改发强度：默认 minimal，用户手动点开才给 medium。
 * 不给 high：argon 到 high 才真的思考，正文首字 30 秒以上，必被兜底抢先；medium 实测思考 token 为 0。
 * hydrogen 关着时发 low（实测比 minimal 略快，见 alwaysRevealsReasoning）。
 * gemini-helium（hydrogen 的继任，型号名不带 gemini-4）同样不许关思考，走同一套强度参数；
 * 关着时发 minimal。
 * reveal = 要不要上游回传思考：对话恒为 true（见 reasoning-display.ts）；不传（润色）时只有开着或 hydrogen 才回传。
 */
export function openRouterReasoning(
  model: Pick<ResolvedModel, 'provider' | 'providerModelId'>,
  thinkingEnabled: boolean | undefined,
  reveal?: boolean
): Record<string, unknown> {
  if (/^google\/gemini-(4-|helium)/.test(model.providerModelId.toLowerCase())) {
    const enabled = thinkingEnabled === true;
    const alwaysReveal = alwaysRevealsReasoning(model);
    const offEffort = alwaysReveal ? 'low' : 'minimal';
    return {
      effort: enabled ? 'medium' : offEffort,
      exclude: !(reveal ?? (enabled || alwaysReveal)),
    };
  }
  const enabled = thinkingEnabled ?? true;
  return { enabled, exclude: !(reveal ?? enabled) };
}

function plainMessages(request: GenerationRequest, thinkingEnabled: boolean): UpstreamMessage[] {
  const messages = request.messages.map(({ role, content }) => ({ role, content }));
  return request.model.provider === 'surplus'
    ? withDirectOutputHint(messages, request.model.providerModelId, thinkingEnabled)
    : messages;
}

export function buildUpstreamBody(
  request: GenerationRequest,
  providerPreferences: OpenRouterProviderPreferences | null
): Record<string, unknown> {
  const capability = LLM_PROVIDER_CAPABILITIES[request.model.provider];
  const thinkingEnabled = request.thinkingEnabled ?? true;
  const messages: UpstreamMessage[] =
    request.promptCaching && capability.promptCachingMode === 'openrouter_anthropic_cache_control'
      ? applyPromptCaching(request.messages, request.model.openRouterModelId)
      : plainMessages(request, thinkingEnabled);

  const packyEffort = packyGrokReasoningEffort(request);

  return {
    model: request.model.providerModelId,
    messages,
    stream: request.stream,
    // 「模型 × 供应商」路由：屏蔽 -> ignore，优先 -> order + allow_fallbacks（运营在 admin 配置）。
    // 未命中规则的模型不带 provider 字段，交给 OpenRouter 默认路由。
    ...(capability.supportsOpenRouterProviderRouting && providerPreferences
      ? { provider: providerPreferences }
      : {}),
    // Surplus 的白名单 / 排序 / 屏蔽由 generation-dispatch 按 surplus-route 加（首发与兜底不同）。
    ...(request.model.provider === 'venice'
      ? {
          venice_parameters: {
            include_venice_system_prompt: false,
            disable_thinking: !thinkingEnabled,
            strip_thinking_response: !revealsReasoning(request),
          },
          reasoning: { enabled: thinkingEnabled },
          ...(request.stream ? { stream_options: { include_usage: true } } : {}),
        }
      : request.model.provider === 'openrouter'
        ? {
            reasoning: openRouterReasoning(
              request.model,
              request.thinkingEnabled,
              request.revealReasoning
            ),
          }
        : (request.model.provider === 'surplus' || isRelayProvider(request.model.provider)) &&
            request.stream
          ? { stream_options: { include_usage: true } }
          : {}),
    ...(packyEffort ? { reasoning_effort: packyEffort } : {}),
    ...(request.promptCaching &&
    capability.promptCachingMode === 'venice_prompt_cache_key' &&
    request.sessionId
      ? { prompt_cache_key: `session:${request.sessionId}` }
      : {}),
    // 简洁卡恒为空对象；高级卡是玩家或作者调过的模型参数，没调过的不传
    ...request.sampling,
  };
}
