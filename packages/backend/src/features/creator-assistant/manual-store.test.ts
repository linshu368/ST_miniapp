import { describe, expect, it, beforeEach } from 'vitest';
import { emptyCharacterDraft } from '@miniapp/shared';
import { formatAssistantPageContext } from './prompt.js';
import {
  getCreatorManual,
  getCreatorManualAssetSvg,
  getCreatorManualDoc,
  isSafeRelativePath,
  resetCreatorManualCacheForTests,
} from './manual-store.js';

describe('creator-assistant manual-store & pageContext', () => {
  beforeEach(() => {
    delete process.env.CREATOR_MANUAL_DIR;
    delete process.env.CREATOR_MANUAL_BASE_URL;
    resetCreatorManualCacheForTests();
  });

  it('loads all 10 modules and excludes rag_include=false docs from RAG knowledge base', async () => {
    const manual = await getCreatorManual();
    expect(manual.sourceKind).toBe('builtin');
    expect(manual.tree.assistant_name).toBe('写卡助手');
    expect(manual.tree.modules).toHaveLength(10);
    expect(manual.docTitles.size).toBe(31);
    expect(manual.assetPaths.size).toBe(9);
    expect(manual.ragKnowledgeBase).toContain('40%');
    expect(manual.ragKnowledgeBase).toContain('角色卡生态构建与定期质量评估');
    expect(manual.ragKnowledgeBase).not.toContain('=== 文档：4 套官方内置预设模板原文');
    expect(manual.ragKnowledgeBase).not.toContain(
      '=== 文档：《白塔司冷血裁决官·沈知微》完整旗舰级背景剧本'
    );
    expect(manual.systemPromptTemplate).toContain('{{KNOWLEDGE_BASE}}');
    expect(manual.systemPromptTemplate).toContain('{{PAGE_CONTEXT}}');
  });

  it('allows reading rag-excluded docs for human viewing and blocks traversal paths', async () => {
    const presetDoc = await getCreatorManualDoc(
      '03-background-and-preset/official-preset-templates.md'
    );
    expect(presetDoc).not.toBeNull();
    expect(presetDoc?.markdown).toContain('活的世界与真实因果');
    expect(presetDoc?.markdown.startsWith('---')).toBe(false);

    expect(await getCreatorManualDoc('../manifest.json')).toBeNull();
    expect(await getCreatorManualDoc('assistant-system-prompt.md')).toBeNull();
    expect(isSafeRelativePath('../../etc/passwd')).toBe(false);
  });

  it('serves whitelisted SVGs only', async () => {
    const svg = await getCreatorManualAssetSvg('assets/05-status-bar-10-styles.svg');
    expect(svg).toContain('<svg');
    const ecoSvg = await getCreatorManualAssetSvg('assets/09-ecosystem-quality-lifecycle.svg');
    expect(ecoSvg).toContain('<svg');
    expect(await getCreatorManualAssetSvg('assets/not-exist.svg')).toBeNull();
    expect(await getCreatorManualAssetSvg('../README.md')).toBeNull();
  });

  it('formats editor pageContext with missing fields and status bar issues', () => {
    const draft = emptyCharacterDraft();
    draft.name = '沈知微';
    const text = formatAssistantPageContext({
      page: 'editor_new',
      pathname: '/creation/characters/new',
      cardState: 'unsaved_draft',
      visibility: 'private',
      hasCover: false,
      missingFields: ['角色形象', '状态栏'],
      statusBarIssues: ['「好感度」的开局值要写成：比如 30/100'],
      draft,
    });
    expect(text).toContain('新建角色卡编辑页');
    expect(text).toContain('角色形象、状态栏');
    expect(text).toContain('「好感度」的开局值要写成');
    expect(text).toContain('沈知微');
  });
});
