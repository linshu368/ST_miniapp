import { afterEach, describe, expect, it } from 'vitest';
import {
  getPlayerManual,
  getPlayerManualAssetSvg,
  getPlayerManualDoc,
  resetPlayerManualCacheForTests,
} from './manual-store.js';
import { buildPlayerAssistantSystemPrompt, formatPlayerAssistantPageContext } from './prompt.js';

describe('player-assistant manual store & prompt builder', () => {
  afterEach(() => {
    delete process.env.PLAYER_MANUAL_BASE_URL;
    delete process.env.PLAYER_MANUAL_DIR;
    resetPlayerManualCacheForTests();
  });

  it('loads builtin 5-module player manual, 24 docs, 8 SVGs, and preserves secrecy rules', async () => {
    const manual = await getPlayerManual();
    expect(manual.sourceKind).toBe('builtin');
    expect(manual.tree.assistant_name).toBe('AI玩法助手');
    expect(manual.tree.title).toBe('秘境玩家游玩手册');
    expect(manual.tree.modules).toHaveLength(5);
    expect(manual.docTitles.size).toBe(24);
    expect(manual.assetPaths.size).toBe(8);
    expect(manual.systemPromptTemplate).toContain('AI玩法助手');
    expect(manual.systemPromptTemplate).toContain('[[HANDOFF_AVAILABLE]]');

    // 核心模块与关键概念均在 RAG 知识库中（含全部 8 张图解的文字版镜像）
    expect(manual.ragKnowledgeBase).toContain('极高优先级');
    expect(manual.ragKnowledgeBase).toContain('定期压缩');
    expect(manual.ragKnowledgeBase).toContain('数百轮');
    expect(manual.ragKnowledgeBase).toContain('数十轮');
    expect(manual.ragKnowledgeBase).toContain('定期时间段在线');

    // 红线检查：不能在手册知识库里泄露内部长期记忆滚动字数参数或写死签到数值
    expect(manual.ragKnowledgeBase).not.toMatch(/12000\s*字|12,000\s*字|6000\s*字|6,000\s*字/);
    expect(manual.ragKnowledgeBase).not.toMatch(/每日签到固定送\s*\d+|签到送\s*20\s*星尘/);
  });

  it('reads whitelisted docs and SVGs while blocking path traversal', async () => {
    const doc = await getPlayerManualDoc('02-chat-experience/custom-drawer-and-priority.md');
    expect(doc).not.toBeNull();
    expect(doc!.markdown).toContain('文风偏好');

    const badDoc = await getPlayerManualDoc('../../package.json');
    expect(badDoc).toBeNull();

    const svg = await getPlayerManualAssetSvg('assets/03-custom-priority-and-tuning.svg');
    expect(svg).not.toBeNull();
    expect(svg).toContain('<svg');

    const badSvg = await getPlayerManualAssetSvg('../manifest.json');
    expect(badSvg).toBeNull();
  });

  it('formats read-only chat config context without chat message text', () => {
    const text = formatPlayerAssistantPageContext({
      page: 'chat',
      pathname: '/chat/char-123',
      modelTier: 'standard',
      modelLabel: '标准引擎主力',
      driveModeLabel: '共创推进',
      wordCountLabel: '偏长',
      narrativePersonLabel: '第一人称',
      enabledReplyStyleNames: ['细腻描写'],
      hasCustomInstructions: true,
      customInstructionsLength: 120,
      enabledCustomStyleCount: 2,
      showOptions: true,
      showMemory: true,
      thinkingEnabled: false,
      personaMode: 'persona',
      hasCharacterNotes: true,
      statusBarSource: 'player',
    });

    expect(text).toContain('角色对话页（/chat/char-123）');
    expect(text).toContain('标准引擎 · 「标准引擎主力」');
    expect(text).toContain('共创推进');
    expect(text).toContain('约 120 字');
    expect(text).toContain('自建回复风格数：2 个');
    expect(text).toContain('深度思考（Thinking）：未开启');
    expect(text).toContain('已使用玩家自定义版状态栏');
    expect(text).toContain('不包含玩家的私密聊天正文记录');

    const prompt = buildPlayerAssistantSystemPrompt(
      'HEAD\n{{KNOWLEDGE_BASE}}\nCTX\n{{PAGE_CONTEXT}}',
      'KB_BODY',
      text
    );
    expect(prompt).toContain('KB_BODY');
    expect(prompt).toContain('标准引擎主力');
  });
});
