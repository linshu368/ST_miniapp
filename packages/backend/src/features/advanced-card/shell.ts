import {
  emptyCharacterDraft,
  type AdvancedCardContent,
  type CharacterDraft,
} from '@miniapp/shared';

/**
 * 高级卡在 character_creations 里的外壳：大厅、详情、作者列表只读这几项，正文在 advanced_card_drafts。
 * 外壳有自己的长度上限，超出的部分只影响这些列表的展示，正文不受影响。
 */
export function advancedCardShell(content: AdvancedCardContent): {
  draft: CharacterDraft;
  runtime: Record<string, unknown>;
} {
  const tags = content.info.tags.map((tag) => tag.trim().slice(0, 40)).filter(Boolean);
  const draft: CharacterDraft = {
    ...emptyCharacterDraft(),
    name: content.info.title.slice(0, 120),
    description: content.info.summary.slice(0, 20_000),
    opening: (content.display.openings[0]?.user ?? '').slice(0, 20_000),
    tags: [...new Set(tags)].slice(0, 10),
  };
  return {
    draft,
    // system_prompt 恒为空：现有链路万一读到外壳，只会没有设定，不会把高级卡当简洁卡跑。
    runtime: {
      name: draft.name,
      description: draft.description,
      first_mes: draft.opening,
      system_prompt: '',
      status_bar: null,
      reply_guide: null,
    },
  };
}
