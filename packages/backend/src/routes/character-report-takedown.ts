import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CsCharacterReportTakedownSchema,
  fail,
  ok,
  type CsCharacterReportTakedownData,
} from '@miniapp/shared';
import { clearLobbyFeaturedSnapshot } from '../features/lobby/featured-snapshot.js';
import { prisma } from '../lib/db.js';
import { requestLogger } from '../lib/logger.js';
import { insertUserNotification } from '../lib/notifications.js';
import { getDomainDb } from '../lib/supabase.js';
import { config } from '../platform/config.js';

const TIMEOUT_MS = 8_000;

interface CreationSnapshot {
  owner_user_id: string;
  visibility: string;
  state: string;
  revision: number;
  deleted_at: string | null;
  draft: unknown;
}

function verifyInternalCsSecret(provided: string | string[] | undefined): boolean {
  const expected = config.csService.secret;
  const raw = Array.isArray(provided) ? provided[0] : provided;
  if (!expected || !raw) return false;
  const a = Buffer.from(raw);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function extractDraftName(draft: unknown): string {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return '';
  const name = (draft as { name?: unknown }).name;
  return typeof name === 'string' ? name.trim() : '';
}

async function readCreationSnapshot(characterId: string): Promise<CreationSnapshot | null> {
  const { data, error } = await getDomainDb('app_core')
    .from('character_creations')
    .select('owner_user_id,visibility,state,revision,deleted_at,draft')
    .eq('character_id', characterId)
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS))
    .maybeSingle();
  if (error) throw error;
  return (data as CreationSnapshot | null) ?? null;
}

async function switchCreatorCardToPrivate(
  characterId: string,
  creation: CreationSnapshot
): Promise<void> {
  if (creation.deleted_at || creation.visibility !== 'public' || creation.state !== 'ready') return;

  const attempt = async (revision: number) =>
    getDomainDb('app_core')
      .rpc('mutate_creator_character', {
        p_user_id: creation.owner_user_id,
        p_character_id: characterId,
        p_action: 'visibility',
        p_expected_revision: revision,
        p_payload: { visibility: 'private' },
      })
      .abortSignal(AbortSignal.timeout(TIMEOUT_MS));

  const first = await attempt(creation.revision);
  if (!first.error) return;
  if (first.error.code === 'P0409') {
    const fresh = await readCreationSnapshot(characterId);
    if (!fresh || fresh.deleted_at || fresh.visibility !== 'public' || fresh.state !== 'ready') {
      return;
    }
    const second = await attempt(fresh.revision);
    if (!second.error) return;
    throw second.error;
  }
  throw first.error;
}

async function lockCharacterListingOffShelf(characterId: string): Promise<void> {
  const { error } = await getDomainDb('app_core')
    .from('character_listings')
    .update({ enabled: false, updated_at: new Date().toISOString() })
    .eq('character_id', characterId)
    .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
  if (error) throw error;
  clearLobbyFeaturedSnapshot();
}

export function buildCreatorTakedownNotice(cardTitle: string, note?: string) {
  const shortTitle = cardTitle.slice(0, 40);
  const fullTitle = cardTitle.slice(0, 80);
  const extra = note?.trim() ? `\n补充说明：${note.trim()}` : '';
  return {
    title: `角色卡《${shortTitle}》下架提醒`,
    body:
      `你好，你的角色卡《${fullTitle}》因收到原创设定或搬运相关反馈，经人工核实，目前已将该角色卡下架并转为私密状态。${extra}\n\n` +
      '平台鼓励原创角色创作，本次仅针对该卡片做下架提醒，不影响你的账号正常使用及创作其他原创作品。如有疑问或需补充原创说明，可前往「我的 - 客服」联系我们。',
  };
}

export function buildReporterResolvedNotice(cardTitle: string) {
  const shortTitle = cardTitle.slice(0, 40);
  const fullTitle = cardTitle.slice(0, 80);
  return {
    title: `你举报的角色卡《${shortTitle}》已处理`,
    body: `你好，感谢你的反馈！经人工核实，你举报的角色卡《${fullTitle}》现已下架处理，同时我们已向相关创作者发送站内提醒。具体回复也可在「我的 - 客服」查看。`,
  };
}

async function notifyRelatedParties(input: {
  cardTitle: string;
  creatorUserId: string | null;
  reporterUserId: string | undefined;
  note: string | undefined;
  shouldNotify: boolean;
}): Promise<{ creatorNotified: boolean; reporterNotified: boolean }> {
  if (!input.shouldNotify) return { creatorNotified: false, reporterNotified: false };
  let creatorNotified = false;
  let reporterNotified = false;

  if (input.creatorUserId && input.creatorUserId !== input.reporterUserId) {
    const notice = buildCreatorTakedownNotice(input.cardTitle, input.note);
    await insertUserNotification({
      userId: input.creatorUserId,
      category: 'system',
      title: notice.title,
      body: notice.body,
    });
    creatorNotified = true;
  }

  if (input.reporterUserId) {
    const notice = buildReporterResolvedNotice(input.cardTitle);
    await insertUserNotification({
      userId: input.reporterUserId,
      category: 'interaction',
      title: notice.title,
      body: notice.body,
    });
    reporterNotified = true;
  }

  return { creatorNotified, reporterNotified };
}

async function handleTakedown(request: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'no-store');
  if (!verifyInternalCsSecret(request.headers['x-cs-internal-secret'])) {
    return reply.status(401).send(fail('UNAUTHORIZED', 'Unauthorized'));
  }

  const parsed = CsCharacterReportTakedownSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply
      .status(400)
      .send(fail('BAD_REQUEST', parsed.error.issues[0]?.message ?? '下架请求参数无效'));
  }

  const log = requestLogger(request.log, 'character-report');
  const startedAt = performance.now();
  const { character_id, reporter_user_id, operator_name, note } = parsed.data;

  const [card, creation] = await Promise.all([
    prisma.character.findUnique({
      where: { id: character_id },
      select: {
        id: true,
        name: true,
        is_test: true,
        listing: { select: { enabled: true, archived_at: true } },
      },
    }),
    readCreationSnapshot(character_id),
  ]);

  if (!card || card.is_test) {
    return reply.status(404).send(fail('NOT_FOUND', '角色不存在或不可下架'));
  }

  const cardTitle = card.name.trim() || extractDraftName(creation?.draft) || '未命名角色';
  const wasListed = card.listing?.enabled === true && card.listing.archived_at === null;
  const wasCreatorPublic = Boolean(
    creation && !creation.deleted_at && creation.visibility === 'public'
  );
  const wasActive = wasListed || wasCreatorPublic;

  if (creation) await switchCreatorCardToPrivate(character_id, creation);
  await lockCharacterListingOffShelf(character_id);

  const { creatorNotified, reporterNotified } = await notifyRelatedParties({
    cardTitle,
    creatorUserId: creation?.owner_user_id ?? null,
    reporterUserId: reporter_user_id,
    note,
    shouldNotify: wasActive,
  });

  log.biz.info(
    {
      event: 'character.report.takedown_completed',
      characterId: character_id,
      operatorName: operator_name,
      alreadyDelisted: !wasActive,
      creatorNotified,
      reporterNotified,
      durationMs: Math.round(performance.now() - startedAt),
    },
    '客服工作台已完成被举报角色卡下架并通知相关方'
  );

  return reply.send(
    ok<CsCharacterReportTakedownData>({
      character_id,
      character_name: cardTitle,
      already_delisted: !wasActive,
      creator_notified: creatorNotified,
      reporter_notified: reporterNotified,
    })
  );
}

export default async function characterReportTakedownRoutes(app: FastifyInstance) {
  // @frontend-ready: false — 仅供 ST_cs_platform 工作台通过共享密钥调用
  app.post('/api/internal/cs/character-report-takedown', handleTakedown);
}
