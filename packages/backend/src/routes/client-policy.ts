import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { ClientSurfaceSchema, fail, ok } from '@miniapp/shared';
import { resolveClientPolicy } from '../features/client-policy/resolve-policy.js';
import { observation } from '../platform/observability/runtime.js';

/** Public presentation policy never authorizes an operation or contains account data. */
export default async function clientPolicyRoutes(app: FastifyInstance) {
  app.get('/api/client-policy', async (request, reply) => {
    const query = request.query as { surface?: unknown; schema_version?: unknown };
    const surface = ClientSurfaceSchema.safeParse(query.surface ?? 'telegram');
    const version = query.schema_version ?? '1';
    if (!surface.success || (version !== '1' && version !== '2' && version !== '3'))
      return reply
        .status(400)
        .send(fail('BAD_REQUEST', 'Unsupported client policy schema or surface'));
    const fullPolicy = resolveClientPolicy(surface.data);
    // 旧版前端（schema_version=1）使用了 z.object(...).strict()，不能下发新增顶层字段，
    // 否则滚动发布期间旧前端会因 Unrecognized keys 报“暂时无法获取登录方式”。
    // schema_version=2 的前端对 features 也是 .strict()，同理不能下发它不认识的开关；
    // 3 起的前端会忽略不认识的开关，再加开关不用升版本。
    const {
      'chat.continuation_share': _continuationShare,
      'chat.image': _chatImage,
      'chat.voice': _chatVoice,
      'creation.advanced': _creationAdvanced,
      ...featuresV2
    } = fullPolicy.features;
    const policy =
      version === '3'
        ? { ...fullPolicy, schema_version: 3 as const }
        : version === '2'
          ? { ...fullPolicy, schema_version: 2 as const, features: featuresV2 }
          : {
              schema_version: 1 as const,
              revision: fullPolicy.revision,
              surface: fullPolicy.surface,
              authentication: fullPolicy.authentication,
              web_checkout: fullPolicy.web_checkout,
              telegram_identity_required: fullPolicy.telegram_identity_required,
            };
    const etag = `"${createHash('sha256').update(JSON.stringify(policy)).digest('hex').slice(0, 24)}"`;
    reply.header('ETag', etag);
    // A disabled capability must converge promptly; existing order settlement does not read this cache.
    reply.header('Cache-Control', 'public, max-age=30, must-revalidate');
    observation.emit('client_policy.resolve', 'client_policy.read', {
      outcome: 'succeeded',
      stage: surface.data,
      config_version: Number(version),
    });
    if (request.headers['if-none-match'] === etag) return reply.status(304).send();
    return ok(policy);
  });
}
