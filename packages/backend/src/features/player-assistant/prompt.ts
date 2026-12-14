import type { PlayerAssistantPageContext } from '@miniapp/shared';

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

/** 组装最终喂给游玩AI助手大模型的 System Prompt。 */
export function buildPlayerAssistantSystemPrompt(
  template: string,
  knowledgeBase: string,
  pageContextText: string
): string {
  const withKb = template.includes('{{KNOWLEDGE_BASE}}')
    ? template.replace('{{KNOWLEDGE_BASE}}', knowledgeBase)
    : `${template}\n\n${knowledgeBase}`;
  return withKb.includes('{{PAGE_CONTEXT}}')
    ? withKb.replace('{{PAGE_CONTEXT}}', pageContextText)
    : `${withKb}\n\n当前页面只读配置上下文：\n${pageContextText}`;
}
