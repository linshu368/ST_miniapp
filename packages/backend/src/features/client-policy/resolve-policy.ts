import { ClientPolicySchema, type ClientPolicy, type ClientSurface } from '@miniapp/shared';
import { buildSurfaceBasePolicy } from './config/index.js';
import { POLICY_PLUGINS } from './plugins/index.js';

export function resolveClientPolicy(surface: ClientSurface): ClientPolicy {
  const ctx = { surface };
  const resolved = POLICY_PLUGINS.reduce(
    (current, plugin) => plugin(current, ctx),
    buildSurfaceBasePolicy(surface)
  );
  return ClientPolicySchema.parse(resolved);
}
