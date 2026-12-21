import { FastifyInstance } from 'fastify';
import { fail, ok } from '@miniapp/shared';
import type { GetVipStatusData, MarkVipEntryViewedData } from '@miniapp/shared';

import { requireProductAuth } from '../middleware/product-auth.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requestLogger } from '../lib/logger.js';
import { readVipBenefits, VipStatusService } from '../features/vip/vip-status.js';
import { readVipRenewalOffer } from '../features/vip/renewal-read.js';

export default async function vipRoutes(app: FastifyInstance) {
  const vip = new VipStatusService();

  app.get('/api/vip/status', { preHandler: [requireProductAuth] }, async (request, reply) => {
    if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
    const dbUser = await getOrCreateDbUser(request.user);
    const log = requestLogger(request.log, 'vip');
    const [status, benefits] = await Promise.all([
      vip.getStatus(dbUser.id, log),
      readVipBenefits(log),
    ]);
    const renewalOffer = status.active
      ? await readVipRenewalOffer({
          userId: dbUser.id,
          validUntil: status.valid_until,
          nowMs: Date.now(),
          log,
        })
      : null;
    return reply.send(ok<GetVipStatusData>({ ...status, benefits, renewal_offer: renewalOffer }));
  });

  app.post(
    '/api/vip/entry-viewed',
    { preHandler: [requireProductAuth] },
    async (request, reply) => {
      if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
      const dbUser = await getOrCreateDbUser(request.user);
      const log = requestLogger(request.log, 'vip');
      try {
        const [status, benefits] = await Promise.all([
          vip.markEntryViewed(dbUser.id, log),
          readVipBenefits(log),
        ]);
        const renewalOffer = status.active
          ? await readVipRenewalOffer({
              userId: dbUser.id,
              validUntil: status.valid_until,
              nowMs: Date.now(),
              log,
            })
          : null;
        return reply.send(
          ok<MarkVipEntryViewedData>({ ...status, benefits, renewal_offer: renewalOffer })
        );
      } catch (err) {
        log.sys.error(
          { err, event: 'vip.entry.view_failed', userId: dbUser.id },
          '标记 VIP 入口失败'
        );
        return reply.status(500).send(fail('VIP_ENTRY_VIEW_FAILED', '暂时无法记录 VIP 入口状态'));
      }
    }
  );
}
