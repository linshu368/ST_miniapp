import type { ClientPolicy, ClientSurface } from '@miniapp/shared';

export interface PolicyContext {
  surface: ClientSurface;
}

/** 可插拔策略解析插件：按顺序接收并变换端策略，不读取用户会话或私有数据。 */
export type PolicyPlugin = (policy: ClientPolicy, ctx: PolicyContext) => ClientPolicy;
