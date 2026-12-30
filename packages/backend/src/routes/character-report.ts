import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  CHARACTER_REPORT_REASON_LABELS,
  MAX_CHARACTER_REPORT_IMAGES,
  MAX_SUPPORT_IMAGE_BYTES,
  SubmitCharacterReportSchema,
  fail,
  ok,
  type CharacterReportReason,
  type SendSupportMessageRequest,
  type SubmitCharacterReportData,
} from '@miniapp/shared';
import { canUseCharacter } from '../features/creator/access.js';
import { isOfficialCreator } from '../features/creator/official.js';
import { publicAuthorName } from '../features/creator/public-author.js';
import { callCsService, CS_SERVICE_IMAGE_TIMEOUT_MS } from '../lib/cs-service.js';
import { prisma } from '../lib/db.js';
import { requestLogger } from '../lib/logger.js';
import { getOrCreateDbUser } from '../lib/user.js';
import { requireProductAuth } from '../middleware/product-auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const REPORT_BODY_LIMIT =
  Math.ceil((MAX_SUPPORT_IMAGE_BYTES * MAX_CHARACTER_REPORT_IMAGES * 4) / 3) + 128 * 1024;

const RATE_WINDOW_MS = 60 * 60 * 1000;
const MAX_REPORTS_PER_HOUR = 5;
const MAX_CACHE_ENTRIES = 5_000;

const completedReports = new Map<string, number>();
const userHistory = new Map<string, number[]>();

export function resetCharacterReportRateLimitForTest(): void {
  completedReports.clear();
  userHistory.clear();
}

interface ReportedCharacterTarget {
  id: string;
  name: string;
  authorName: string;
  ownerUserId: string | null;
  createdAt: Date | null;
  listedAt: Date | null;
}

export function decodedBase64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

/** 从本次举报幂等 UUID 确定性派生多图消息 ID，保证超时重试时每张图都不会重复入库。 */
export function deriveReportClientMsgId(reportId: string, index: number): string {
  if (index === 0) return reportId.toLowerCase();
  const hex = createHash('sha256').update(`character-report:${reportId}:${index}`).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function formatBeijingTimestamp(date: Date | null): string {
  if (!date || Number.isNaN(date.getTime())) return '—';
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, 19).replace('T', ' ')} (UTC+8)`;
}

export function formatCharacterReportBody(input: {
  reason: CharacterReportReason;
  detail: string;
  target: ReportedCharacterTarget;
  imageCount: number;
}): string {
  const label = CHARACTER_REPORT_REASON_LABELS[input.reason];
  const ownerDisplay = input.target.ownerUserId
    ? `${input.target.authorName}（作者ID: ${input.target.ownerUserId}）`
    : `${input.target.authorName}（平台角色）`;
  const lines = [
    `【角色卡举报 · ${label}】`,
    `被举报角色：${input.target.name}`,
    `角色卡 ID：${input.target.id}`,
    `被举报作者：${ownerDisplay}`,
    `建卡时间：${formatBeijingTimestamp(input.target.createdAt)}`,
    `上架时间：${formatBeijingTimestamp(input.target.listedAt)}`,
    ...(input.imageCount > 0 ? [`附带截图：共 ${input.imageCount} 张`] : []),
    '────────────────',
    '举报说明：',
    input.detail.trim(),
  ];
  return lines.join('\n').slice(0, 4000);
}

async function lookupReportedCharacter(
  characterId: string,
  reporterId: string
): Promise<
  { kind: 'not_found' } | { kind: 'self_report' } | { kind: 'ok'; target: ReportedCharacterTarget }
> {
  if (!(await canUseCharacter(reporterId, characterId))) return { kind: 'not_found' };
  const [card, creationRows] = await Promise.all([
    prisma.character.findUnique({
      where: { id: characterId },
      select: {
        id: true,
        name: true,
        creator: true,
        created_at: true,
        listing: { select: { last_listed_at: true } },
      },
    }),
    prisma.$queryRaw<
      Array<{
        owner_user_id: string;
        created_at: Date;
        display_name: string | null;
        tg_first_name: string | null;
      }>
    >`
      SELECT creation.owner_user_id::text AS owner_user_id,
             creation.created_at,
             settings.display_name,
             settings.tg_first_name
      FROM app_core.character_creations creation
      LEFT JOIN app_core.users settings ON settings.id = creation.owner_user_id
      WHERE creation.character_id = ${characterId}::uuid
    `,
  ]);
  if (!card) return { kind: 'not_found' };
  const creation = creationRows[0];
  if (creation?.owner_user_id === reporterId) return { kind: 'self_report' };
  const official = isOfficialCreator(creation?.owner_user_id);
  const authorName = official
    ? '官方'
    : creation
      ? publicAuthorName(creation)
      : card.creator || '未知作者';
  return {
    kind: 'ok',
    target: {
      id: card.id,
      name: card.name,
      authorName,
      ownerUserId: official ? null : (creation?.owner_user_id ?? null),
      createdAt: creation?.created_at ?? card.created_at ?? null,
      listedAt: card.listing?.last_listed_at ?? null,
    },
  };
}

function pruneMapCap<V>(map: Map<string, V>): void {
  if (map.size < MAX_CACHE_ENTRIES) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) map.delete(oldest);
}

function isDuplicateReport(dedupeKey: string, now: number): boolean {
  const previous = completedReports.get(dedupeKey);
  if (previous === undefined) return false;
  if (now - previous > RATE_WINDOW_MS) {
    completedReports.delete(dedupeKey);
    return false;
  }
  return true;
}

function isRateLimited(userId: string, now: number): boolean {
  const recent = (userHistory.get(userId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (recent.length > 0) userHistory.set(userId, recent);
  else userHistory.delete(userId);
  return recent.length >= MAX_REPORTS_PER_HOUR;
}

function recordCompletedReport(userId: string, dedupeKey: string, now: number): void {
  pruneMapCap(completedReports);
  completedReports.set(dedupeKey, now);
  const recent = (userHistory.get(userId) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS);
  recent.push(now);
  pruneMapCap(userHistory);
  userHistory.set(userId, recent);
}

async function deliverReportToCs(input: {
  reporterId: string;
  reportId: string;
  reason: CharacterReportReason;
  detail: string;
  images: Array<{ data_base64: string }>;
  target: ReportedCharacterTarget;
}): Promise<void> {
  const label = CHARACTER_REPORT_REASON_LABELS[input.reason];
  const directAssign = {
    role: 'ops' as const,
    reason: `【角色卡举报】${label}：${input.target.name}`.slice(0, 120),
  };
  const primaryBody = formatCharacterReportBody({
    reason: input.reason,
    detail: input.detail,
    target: input.target,
    imageCount: input.images.length,
  });
  const firstImage = input.images[0];
  const messages: SendSupportMessageRequest[] = [
    {
      body: primaryBody,
      client_msg_id: deriveReportClientMsgId(input.reportId, 0),
      ...(firstImage ? { image: firstImage } : {}),
      direct_assign: directAssign,
    },
    ...input.images.slice(1).map((img, offset) => ({
      body: `【角色卡举报补充截图 ${offset + 2}/${input.images.length}】${input.target.name}`,
      client_msg_id: deriveReportClientMsgId(input.reportId, offset + 1),
      image: img,
      direct_assign: directAssign,
    })),
  ];

  const path = `/internal/app/users/${input.reporterId}/messages`;
  for (const msg of messages) {
    const { status } = await callCsService(
      'POST',
      path,
      msg,
      msg.image ? CS_SERVICE_IMAGE_TIMEOUT_MS : undefined
    );
    if (status >= 400) {
      throw Object.assign(new Error(`cs report rejected with status ${status}`), {
        upstreamStatus: status,
      });
    }
  }
}

async function handleCharacterReport(request: FastifyRequest, reply: FastifyReply) {
  reply.header('Cache-Control', 'private, no-store');
  if (!request.user) return reply.status(401).send(fail('UNAUTHORIZED', '请先登录'));
  const { id } = request.params as { id: string };
  if (!UUID_RE.test(id)) return reply.status(400).send(fail('BAD_REQUEST', '角色 ID 无效'));

  const parsed = SubmitCharacterReportSchema.safeParse(request.body);
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? '举报填写有误，请检查后重试';
    return reply.status(400).send(fail('BAD_REQUEST', message));
  }
  if (
    parsed.data.images.some((img) => decodedBase64Bytes(img.data_base64) > MAX_SUPPORT_IMAGE_BYTES)
  ) {
    return reply.status(400).send(fail('INVALID_IMAGE', '单张截图不能超过 3MB'));
  }

  const log = requestLogger(request.log, 'character-report');
  const startedAt = performance.now();
  const reporter = await getOrCreateDbUser(request.user);
  const now = Date.now();
  const dedupeKey = `${reporter.id}:${parsed.data.report_id.toLowerCase()}`;
  if (isDuplicateReport(dedupeKey, now)) {
    return reply.send(ok<SubmitCharacterReportData>({ reported: true }));
  }
  if (isRateLimited(reporter.id, now)) {
    return reply
      .header('Retry-After', '3600')
      .status(429)
      .send(fail('RATE_LIMITED', '举报提交有点频繁，请稍后再试'));
  }

  const lookup = await lookupReportedCharacter(id, reporter.id);
  if (lookup.kind === 'not_found') {
    return reply.status(404).send(fail('NOT_FOUND', '角色已不可用'));
  }
  if (lookup.kind === 'self_report') {
    return reply.status(400).send(fail('BAD_REQUEST', '不能举报自己创作的角色卡'));
  }

  try {
    await deliverReportToCs({
      reporterId: reporter.id,
      reportId: parsed.data.report_id,
      reason: parsed.data.reason,
      detail: parsed.data.detail,
      images: parsed.data.images,
      target: lookup.target,
    });
    recordCompletedReport(reporter.id, dedupeKey, Date.now());
    log.biz.info(
      {
        event: 'character.report.submitted',
        characterId: id,
        reason: parsed.data.reason,
        imageCount: parsed.data.images.length,
        durationMs: Math.round(performance.now() - startedAt),
      },
      '角色卡举报已转交客服队列'
    );
    return reply.send(ok<SubmitCharacterReportData>({ reported: true }));
  } catch (err) {
    // 绝不在错误日志中带出用户填写的文本或截图 base64
    log.sys.error(
      {
        err: err instanceof Error ? err : new Error('Character report delivery failed'),
        event: 'character.report.delivery_failed',
        characterId: id,
        durationMs: Math.round(performance.now() - startedAt),
      },
      '角色卡举报投递客服系统失败'
    );
    return reply
      .status(503)
      .send(fail('SERVICE_UNAVAILABLE', '举报暂时未能送达客服审核，内容已保留，请稍后重试'));
  }
}

export default async function characterReportRoutes(app: FastifyInstance) {
  app.post(
    '/api/characters/:id/report',
    { preHandler: [requireProductAuth], bodyLimit: REPORT_BODY_LIMIT },
    handleCharacterReport
  );
}
