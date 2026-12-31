import { describe, expect, it, beforeEach, vi } from 'vitest';
import { emptyCharacterDraft } from '@miniapp/shared';
import { formatAssistantPageContext } from './prompt.js';
import {
  getCreatorManual,
  getCreatorManualAssetSvg,
  getCreatorManualDoc,
  isSafeRelativePath,
  resetCreatorManualCacheForTests,
  setCreatorManualManagedConfigFetcherForTests,
} from './manual-store.js';

describe('creator-assistant manual-store & pageContext', () => {
  beforeEach(() => {
    delete process.env.CREATOR_MANUAL_DIR;
    delete process.env.CREATOR_MANUAL_BASE_URL;
    resetCreatorManualCacheForTests();
    setCreatorManualManagedConfigFetcherForTests(async () => null);
  });

  it('loads all 11 modules and excludes rag_include=false docs from RAG knowledge base', async () => {
    const manual = await getCreatorManual();
    expect(manual.sourceKind).toBe('builtin');
    expect(manual.tree.assistant_name).toBe('写卡助手');
    expect(manual.tree.modules).toHaveLength(11);
    expect(manual.docTitles.size).toBe(33);
    expect(manual.assetPaths.size).toBe(9);
    expect(manual.ragKnowledgeBase).toContain('40%');
    expect(manual.ragKnowledgeBase).toContain('回复要求与偏好');
    expect(manual.ragKnowledgeBase).toContain('不含旗舰模型');
    expect(manual.ragKnowledgeBase).toContain('大世界卡创作、导入与 MOD');
    expect(manual.ragKnowledgeBase).toContain('完全隔离');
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

  it('loads managed_config bundle when published and falls back to builtin on invalid/error', async () => {
    const manifest = {
      doc_id: 'creator-manual',
      title: '秘境角色卡创作手册（热更版）',
      updated_at: '2026-12-22',
      assistant_policy: { name: '写卡助手', system_prompt_path: 'assistant-system-prompt.md' },
      entry: { id: 'overview', title: '总览', path: 'README.md' },
      assets: [{ id: 'a1', title: '图1', path: 'assets/demo.svg' }],
      modules: [{ id: 'm1', title: '写卡热更模块', path: '01/index.md', children: [] }],
    };
    setCreatorManualManagedConfigFetcherForTests(
      vi.fn().mockResolvedValue({
        key: 'creator_assistant_manual_bundle',
        version: 4,
        textValue: null,
        value: {
          schema_version: 1,
          updated_at: '2026-12-22',
          files: {
            'manifest.json': JSON.stringify(manifest),
            'README.md': '# 写卡热更总览',
            '01/index.md': '---\ntitle: 写卡热更模块\n---\n\n写卡热更正文',
            'assistant-system-prompt.md': '```text\n写卡热更提示词\n```',
            'assets/demo.svg': '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
          },
        },
      })
    );

    const manual = await getCreatorManual();
    expect(manual.sourceKind).toBe('managed_config');
    expect(manual.sourceVersion).toBe(4);
    expect(manual.tree.title).toBe('秘境角色卡创作手册（热更版）');
    expect((await getCreatorManualDoc('01/index.md'))?.markdown).toBe('写卡热更正文');
    expect(await getCreatorManualAssetSvg('assets/demo.svg')).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>'
    );

    resetCreatorManualCacheForTests();
    setCreatorManualManagedConfigFetcherForTests(async () => {
      throw new Error('db unavailable');
    });
    expect((await getCreatorManual()).sourceKind).toBe('builtin');
  });
});
