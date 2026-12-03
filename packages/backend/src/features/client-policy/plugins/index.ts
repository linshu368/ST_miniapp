import { envCapabilitiesPlugin } from './env-capabilities.js';
import type { PolicyPlugin } from './types.js';

/**
 * 策略插件执行链。
 * 后续接入 Admin 托管配置热更新时，只需在此末尾追加 runtimeConfigPlugin，无需修改路由与前端。
 */
export const POLICY_PLUGINS: readonly PolicyPlugin[] = [envCapabilitiesPlugin];
