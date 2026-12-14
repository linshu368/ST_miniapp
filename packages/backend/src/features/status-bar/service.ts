/**
 * 状态面板与玩家状态栏的对外操作（路由只做鉴权、参数校验和错误映射）。
 * 面板里状态栏下面是记忆栏：读随面板一起返回，手动更新时状态和记忆并行各跑一次（features/memory-bar）。
 */
import {
  STATUS_REFRESH_COOLDOWN_SECONDS,
  STATUS_REFRESH_CREDITS,
  StatusBarTemplateDraftSchema,
  checkStatusBarTemplate,
  statusInitialText,
  type CharacterStatusBarData,
  type ConversationStatusData,
  type ConversationStatusRefreshData,
  type MemoryRefreshOutcome,
  type StatusBarTemplate,
} from '@miniapp/shared';
import type { RequestLogger } from '../../platform/observability/logger.js';
import { readConversationMemory } from '../memory-bar/service.js';
import { isMemoryChecking, runMemoryCheck } from '../memory-bar/update.js';
import {
  hasRefreshCredits,
  settleStatusRefresh,
} from '../generation/billing/status-refresh-billing.js';
import { resolveEffectiveStatusBar, statusRepo, StatusBarError } from './template.js';
import { isStatusUpdating, runStatusUpdate } from './update.js';

/** 手动更新限频：同一玩家同一会话 60 秒一次（单实例部署，进程内计时即可）。 */
const lastManual = new Map<string, number>();

async function requireSession(userId: string, sessionId: string) {
  const session = await statusRepo().readSession(sessionId, userId);
  if (!session) throw new StatusBarError('STATUS_NOT_FOUND', '对话不存在');
  return session;
}

export async function readConversationStatus(
  userId: string,
  sessionId: string,
  log?: RequestLogger
): Promise<ConversationStatusData> {
  const session = await requireSession(userId, sessionId);
  const [effective, snapshot, memory] = await Promise.all([
    resolveEffectiveStatusBar({
      userId,
      characterId: session.characterId,
      sessionId,
      creatorTest: session.creatorTest,
    }),
    statusRepo().readCurrent(sessionId),
    readConversationMemory(userId, { sessionId, characterId: session.characterId }, log),
  ]);
  const enabled = effective.source !== 'none';
  return {
    source: effective.source,
    template: effective.template,
    snapshot:
      enabled && snapshot
        ? {
            id: snapshot.id,
            text: snapshot.text,
            trigger: snapshot.trigger,
            createdAt: snapshot.createdAt,
            canUndo: snapshot.canUndo,
          }
        : null,
    initialText: effective.template ? statusInitialText(effective.template) : null,
    updating: enabled && isStatusUpdating(sessionId),
    memory,
  };
}

/** 记忆检查出错只记日志，不影响状态更新的结果。 */
async function manualMemoryCheck(
  userId: string,
  sessionId: string,
  log: RequestLogger
): Promise<MemoryRefreshOutcome> {
  try {
    return (await runMemoryCheck({ userId, sessionId, trigger: 'manual', log })).outcome;
  } catch (err) {
    log.sys.error(
      { event: 'memory_bar.update.failed', err, sessionId, trigger: 'manual' },
      '手动检查记忆栏出错'
    );
    return 'failed';
  }
}

/**
 * 手动「立即更新」：所有人可用、限频，每次 STATUS_REFRESH_CREDITS 星尘（角色卡试聊免费）；撞上进行中的自动更新就等它的结果。
 * 状态和记忆并行；状态栏关着时只看记忆。状态栏记下了新状态（有几项没对上格式也算）或记忆栏记下了新内容，
 * 任一处有更新就算成功、扣费；都没有更新且有一处失败才报错，不扣。
 */
export async function refreshConversationStatus(
  userId: string,
  sessionId: string,
  log: RequestLogger
): Promise<ConversationStatusRefreshData> {
  const session = await requireSession(userId, sessionId);
  const key = `${userId}:${sessionId}`;
  const last = lastManual.get(key) ?? 0;
  if (!isStatusUpdating(sessionId) && Date.now() - last < STATUS_REFRESH_COOLDOWN_SECONDS * 1000)
    throw new StatusBarError('STATUS_RATE_LIMITED', '刚更新过，稍等一会儿再试');
  const effective = await resolveEffectiveStatusBar({
    userId,
    characterId: session.characterId,
    sessionId,
    creatorTest: session.creatorTest,
  });
  const statusEnabled = effective.source !== 'none';
  // 余额不够不调模型，也不占限频
  if (!session.creatorTest && !(await hasRefreshCredits(userId, sessionId, log)))
    throw new StatusBarError(
      'INSUFFICIENT_CREDITS',
      `星尘不够了，立即更新每次 ${STATUS_REFRESH_CREDITS} 星尘`
    );
  lastManual.set(key, Date.now());
  // 同步取"是否已在进行"，紧接着发起，中间没有 await：已在进行的那部分是自动更新跑出来的，不算这次收费
  const statusJoined = statusEnabled && isStatusUpdating(sessionId);
  const memoryJoined = isMemoryChecking(sessionId);
  const [status, memoryOutcome] = await Promise.all([
    statusEnabled ? runStatusUpdate({ userId, sessionId, trigger: 'manual', log }) : null,
    manualMemoryCheck(userId, sessionId, log),
  ]);
  const updated =
    status?.outcome === 'ok' || status?.outcome === 'partial' || memoryOutcome === 'recorded';
  if (!updated && (status?.outcome === 'failed' || (!status && memoryOutcome === 'failed')))
    throw new StatusBarError('STATUS_UPDATE_FAILED', '这次没更新成功，再试一次');
  const data = await readConversationStatus(userId, sessionId, log);
  if (!status && !data.memory.enabled)
    throw new StatusBarError('STATUS_DISABLED', '这张卡没有状态栏，记忆栏也关着');
  // 接口已确定返回成功才扣：扣费从不抛错，扣不到只记日志。试聊不扣。
  if (session.creatorTest)
    log.biz.info(
      { event: 'creator_test.status_refresh.free', sessionId, status: status?.outcome ?? null },
      '试聊立即更新，不扣星尘'
    );
  else
    await settleStatusRefresh({
      userId,
      sessionId,
      parts: { status: status?.outcome ?? null, statusJoined, memory: memoryOutcome, memoryJoined },
      log,
    });
  return { ...data, memoryOutcome };
}

export async function undoConversationStatus(
  userId: string,
  sessionId: string,
  log?: RequestLogger
): Promise<ConversationStatusData> {
  await requireSession(userId, sessionId);
  await statusRepo().undo(sessionId, userId);
  return readConversationStatus(userId, sessionId, log);
}

// ── 玩家在工具箱里改这张卡的状态栏 ───────────────────────────────────────────

export async function readCharacterStatusBar(
  userId: string,
  characterId: string
): Promise<CharacterStatusBarData> {
  const effective = await resolveEffectiveStatusBar({ userId, characterId });
  return {
    source: effective.source,
    template: effective.template,
    cardTemplate: effective.cardTemplate,
  };
}

/** 保存前走同一套语义校验；返回第一条问题给玩家看。 */
export async function saveCharacterStatusBar(
  userId: string,
  characterId: string,
  raw: StatusBarTemplate
): Promise<CharacterStatusBarData> {
  const parsed = StatusBarTemplateDraftSchema.safeParse(raw);
  if (!parsed.success) throw new StatusBarError('STATUS_INVALID_TEMPLATE', '状态栏格式不对');
  const issues = checkStatusBarTemplate(parsed.data);
  if (issues.length) throw new StatusBarError('STATUS_INVALID_TEMPLATE', issues[0]!.message);
  await statusRepo().writeOverride(userId, characterId, parsed.data);
  return readCharacterStatusBar(userId, characterId);
}

export async function resetCharacterStatusBar(
  userId: string,
  characterId: string
): Promise<CharacterStatusBarData> {
  await statusRepo().writeOverride(userId, characterId, null);
  return readCharacterStatusBar(userId, characterId);
}
