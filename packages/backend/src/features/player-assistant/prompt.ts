import {
  countPlayerAssistantCompletedRounds,
  type PlayerAssistantChatMessage,
  type PlayerAssistantEarlierMessage,
  type PlayerAssistantPageContext,
} from '@miniapp/shared';

const PAGE_LABELS: Record<PlayerAssistantPageContext['page'], string> = {
  lobby: '秘境角色卡大厅',
  chats: '对话列表页（管理历史会话、分支与文件夹分组）',
  profile: '我的页面（星尘、签到、VIP 与福利中心）',
  chat: '角色对话页',
  support: '人工支持页面（等待人工回复期间随时可继续向 AI玩法助手自助提问）',
};

const TIER_LABELS: Record<NonNullable<PlayerAssistantPageContext['modelTier']>, string> = {
  free_zone: '畅聊引擎（0 星尘免费）',
  light: '轻量引擎',
  standard: '标准引擎',
  premium: '旗舰引擎',
};

const PERSONA_LABELS: Record<NonNullable<PlayerAssistantPageContext['personaMode']>, string> = {
  default: '跟随默认人设',
  none: '不使用人设',
  persona: '已为当前角色单独指定人设',
};

const STATUS_BAR_LABELS: Record<
  NonNullable<PlayerAssistantPageContext['statusBarSource']>,
  string
> = {
  none: '未设置状态栏',
  card: '使用作者原版状态栏',
  player: '已使用玩家自定义版状态栏',
};

/** 仅拼接只读配置元数据用于精准诊断，绝不涉及玩家私密聊天正文。 */
export function formatPlayerAssistantPageContext(
  ctx: PlayerAssistantPageContext | undefined
): string {
  if (!ctx) return '（当前未同步页面配置信息）';
  const lines: string[] = [
    `当前页面：${PAGE_LABELS[ctx.page]}（${ctx.pathname}）`,
    '隐私说明：以下仅为当前界面开关与档位只读状态，不包含玩家的私密聊天正文记录。',
  ];
  if (ctx.modelTier || ctx.modelLabel) {
    const tierText = ctx.modelTier ? TIER_LABELS[ctx.modelTier] : '';
    const modelText = ctx.modelLabel ? `「${ctx.modelLabel}」` : '';
    lines.push(`当前引擎与模型：${[tierText, modelText].filter(Boolean).join(' · ')}`);
  }
  if (ctx.driveModeLabel) lines.push(`当前剧情模式：${ctx.driveModeLabel}`);
  if (ctx.wordCountLabel) lines.push(`当前回复长度档位：${ctx.wordCountLabel}`);
  if (ctx.narrativePersonLabel) lines.push(`当前叙述人称：${ctx.narrativePersonLabel}`);
  if (ctx.enabledReplyStyleNames) {
    lines.push(
      ctx.enabledReplyStyleNames.length > 0
        ? `已开启官方回复风格：${ctx.enabledReplyStyleNames.join('、')}`
        : '已开启官方回复风格：未勾选'
    );
  }
  if (typeof ctx.hasCustomInstructions === 'boolean') {
    const len = ctx.customInstructionsLength ? `（约 ${ctx.customInstructionsLength} 字）` : '';
    lines.push(`文风偏好（手写）：${ctx.hasCustomInstructions ? `已填写${len}` : '未填写'}`);
  }
  if (typeof ctx.enabledCustomStyleCount === 'number') {
    lines.push(`已点亮的自建回复风格数：${ctx.enabledCustomStyleCount} 个`);
  }
  if (typeof ctx.showOptions === 'boolean') {
    lines.push(`回复模块 · 可选项开关：${ctx.showOptions ? '开启' : '关闭'}`);
  }
  if (typeof ctx.showMemory === 'boolean') {
    lines.push(`回复模块 · 记忆栏开关：${ctx.showMemory ? '开启' : '关闭'}`);
  }
  if (typeof ctx.thinkingEnabled === 'boolean') {
    lines.push(
      ctx.thinkingSupported === false
        ? '深度思考（Thinking）：当前模型不支持关闭'
        : `深度思考（Thinking）：${ctx.thinkingEnabled ? '已开启' : '未开启'}`
    );
  }
  if (ctx.personaMode) lines.push(`我的人设状态：${PERSONA_LABELS[ctx.personaMode]}`);
  if (typeof ctx.hasCharacterNotes === 'boolean') {
    lines.push(`单卡补充设定：${ctx.hasCharacterNotes ? '已填写' : '未填写'}`);
  }
  if (ctx.statusBarSource) lines.push(`状态栏版本：${STATUS_BAR_LABELS[ctx.statusBarSource]}`);
  return lines.join('\n');
}

function formatRelativeAgeLabel(ageMinutes: number): string {
  if (ageMinutes < 60) return `${Math.max(1, ageMinutes)}分钟前`;
  if (ageMinutes < 60 * 24) return `${Math.max(1, Math.round(ageMinutes / 60))}小时前`;
  return `${Math.max(1, Math.round(ageMinutes / (60 * 24)))}天前`;
}

/**
 * 格式化时间阶段态势与过往阶段轻量背景参考：
 * - 区分「当前连续追问阶段」（十几分钟持续未解决的重点问题）与「过往阶段旧提问」（几小时/几天前）；
 * - 明确指示模型把核心注意力聚焦在当前阶段，避免旧问题喧宾夺主。
 */
export function formatPlayerAssistantSessionTimeline(input: {
  messages: readonly PlayerAssistantChatMessage[];
  earlierHistory?: readonly PlayerAssistantEarlierMessage[];
  stageDurationMinutes?: number;
}): string {
  const completedRounds = countPlayerAssistantCompletedRounds(input.messages);
  const mins = input.stageDurationMinutes ?? 0;
  const blocks: string[] = [];

  if (mins >= 8 && completedRounds >= 2) {
    blocks.push(
      `当前会话阶段态势：玩家已围绕当前阶段问题连续追问约 ${mins} 分钟（前序已完成 ${completedRounds} 轮），说明常规方案尚未解决卡点。请紧扣当前核心问题，不要重复前文已建议过但未见效的步骤，优先排查隐蔽设置冲突或给出更深一层的替代解法；若已满 3 轮且确属无法自助处理的系统 Bug / 账务异常，可在回复末尾单独附上 [[HANDOFF_AVAILABLE]]。`
    );
  } else if (completedRounds >= 1) {
    const durationNote = mins >= 1 ? `，已持续约 ${mins} 分钟` : '';
    blocks.push(
      `当前会话阶段态势：当前阶段连续追问中（前序已交流 ${completedRounds} 轮${durationNote}），下方主对话即本阶段完整脉络，请直接围绕当前疑惑作答。`
    );
  } else {
    blocks.push(
      '当前会话阶段态势：本阶段首轮提问，请直接针对玩家当前问题给出最简洁有效的结论与操作路径。'
    );
  }

  if (input.earlierHistory && input.earlierHistory.length > 0) {
    const historyLines = input.earlierHistory.map((item) => {
      const speaker = item.role === 'user' ? '玩家' : 'AI助手';
      return `- [${formatRelativeAgeLabel(item.ageMinutes)}] ${speaker}：${item.content}`;
    });
    blocks.push(
      [
        '过往阶段历史问答摘要（距今已间隔超过 30 分钟，仅供轻量背景参考；除非玩家主动提及旧问题，否则严禁翻旧账或混入旧话题，回答核心必须 100% 聚焦下方当前阶段的提问）：',
        ...historyLines,
      ].join('\n')
    );
  }

  return blocks.join('\n\n');
}

/** 组装最终喂给游玩AI助手大模型的 System Prompt。 */
export function buildPlayerAssistantSystemPrompt(
  template: string,
  knowledgeBase: string,
  pageContextText: string,
  sessionTimelineText?: string
): string {
  const withKb = template.includes('{{KNOWLEDGE_BASE}}')
    ? template.replace('{{KNOWLEDGE_BASE}}', knowledgeBase)
    : `${template}\n\n${knowledgeBase}`;
  const withPage = withKb.includes('{{PAGE_CONTEXT}}')
    ? withKb.replace('{{PAGE_CONTEXT}}', pageContextText)
    : `${withKb}\n\n当前页面只读配置上下文：\n${pageContextText}`;
  if (!sessionTimelineText) {
    return withPage.replace('{{SESSION_TIMELINE}}', '（当前为首轮提问，无过往阶段记录）');
  }
  return withPage.includes('{{SESSION_TIMELINE}}')
    ? withPage.replace('{{SESSION_TIMELINE}}', sessionTimelineText)
    : `${withPage}\n\n会话时间阶段与过往参考：\n${sessionTimelineText}`;
}
