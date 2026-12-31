import { randomUUID } from 'node:crypto';
import {
  ADVANCED_ASSIST_FAILED,
  ADVANCED_IMAGE_UNAVAILABLE,
  ADVANCED_IMPORT_UNRECOGNIZED,
  type AdvancedCard,
  type AdvancedChatSettings,
  type AdvancedChatView,
  type AdvancedImportNote,
  type AdvancedModelParams,
  type AdvancedTextRule,
  type AdvancedWorldBookEntry,
  type AssistAdvancedCardRequest,
  AssistAdvancedCardSchema,
  type ChatSession,
  CreateAdvancedCardSchema,
  type CreatorCharacter,
  ImportAdvancedCardSchema,
  PatchAdvancedChatPreferencesSchema,
  PatchAdvancedChatSettingsSchema,
  PublishAdvancedCardSchema,
  PutAdvancedChatWorldBookSchema,
  SaveAdvancedCardSchema,
  TransferAdvancedImageSchema,
  advancedImageAssetId,
  advancedOpeningText,
  advancedPublishMissingFields,
  emptyAdvancedCardContent,
  emptyAdvancedModelParams,
  emptyCharacterDraft,
} from '@miniapp/shared';

/**
 * 高级创作的本地预览：只认最简单的作品文件，字段取标题、引导页、图片和开场白；
 * 要测别的字段，直接在作品文件里放 content.info / content.prompt / content.display。
 * 真实的识别与转换在后端，由 backend 的 convert.test.ts 覆盖，这里只验证界面流程。
 */
export class AdvancedCardFailure {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly message: string
  ) {}
}

type Json = Record<string, unknown>;
const object = (value: unknown): Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Json) : {};
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** 这段对话里开着的 MOD 要画出来的部分 */
export interface ModDisplay {
  count: number;
  css: string;
  background: boolean;
  rules: AdvancedTextRule[];
  params: AdvancedModelParams | null;
}

export function createAdvancedCardFixture(
  api: string,
  ownerId: string,
  modsIn: (session: ChatSession) => ModDisplay
) {
  const cards = new Map<string, AdvancedCard>();
  /** 每次导入请求的编号；断言重试没有换编号 */
  const imports: string[] = [];
  const settings = new Map<string, AdvancedChatSettings>();
  const worldBooks = new Map<string, AdvancedWorldBookEntry[]>();
  let playerParams = emptyAdvancedModelParams();
  const stamp = () => new Date().toISOString();

  function touch(card: AdvancedCard, creatorCards: Map<string, CreatorCharacter>): AdvancedCard {
    const { display, info } = card.content;
    const refs = [display.cover, display.background_desktop, display.background_mobile];
    card.image_urls = Object.fromEntries(
      refs
        .map(advancedImageAssetId)
        .filter((id): id is string => id !== null)
        .map((id) => [id, `${api}/assets/scene.svg?tone=1`])
    );
    card.updated_at = stamp();
    const coverId = advancedImageAssetId(display.cover);
    creatorCards.set(card.id, {
      id: card.id,
      owner_user_id: ownerId,
      name: info.title,
      description: info.summary,
      tags: info.tags,
      draft: { ...emptyCharacterDraft(), name: info.title },
      cover_asset_id: coverId,
      cover_url: coverId ? card.image_urls[coverId]! : null,
      state: card.state,
      visibility: card.visibility,
      review_status: 'not_submitted',
      review_message: null,
      revision: card.revision,
      submitted_revision: null,
      published_revision: card.state === 'ready' ? card.revision : null,
      approved_revision: card.state === 'ready' ? card.revision : null,
      card_format: 'advanced',
      created_at: card.created_at,
      updated_at: card.updated_at,
    });
    return card;
  }

  function importCard(body: unknown, creatorCards: Map<string, CreatorCharacter>) {
    const { id, raw } = ImportAdvancedCardSchema.parse(body);
    imports.push(id);
    const source = object(raw.braindance);
    if (!text(source.title))
      return new AdvancedCardFailure(
        422,
        ADVANCED_IMPORT_UNRECOGNIZED,
        '没认出这个文件，请选春水、日历、风月或酒馆导出的角色卡'
      );
    const assets = object(source.assets);
    const content = emptyAdvancedCardContent();
    content.info.title = text(source.title);
    content.display.guide_html = text(source.description);
    content.display.cover = text(object(assets.cover).desktop);
    content.display.background_mobile = text(object(assets.background).mobile);
    content.display.custom_css = text(assets.customCss);
    content.display.openings = (Array.isArray(source.openings) ? source.openings : []).map(
      (item) => ({ user: text(object(item).user), ai: text(object(item).ai) })
    );
    const given = object(source.content);
    Object.assign(content.info, object(given.info));
    Object.assign(content.prompt, object(given.prompt));
    Object.assign(content.display, object(given.display));
    if (Array.isArray(source.text_rules))
      content.prompt.text_rules = source.text_rules as typeof content.prompt.text_rules;
    const notes: AdvancedImportNote[] = Array.isArray(source.cg)
      ? [{ kind: 'cg', count: source.cg.length }]
      : [];
    return { card: open(id, content, 'chunshui', creatorCards), notes };
  }

  /** 同一个编号重复请求得到同一张卡 */
  function open(
    id: string,
    content: AdvancedCard['content'],
    import_source: AdvancedCard['import_source'],
    creatorCards: Map<string, CreatorCharacter>
  ): AdvancedCard {
    const card: AdvancedCard = cards.get(id) ?? {
      id,
      revision: 1,
      state: 'draft',
      visibility: 'private',
      import_source,
      content,
      image_urls: {},
      created_at: stamp(),
      updated_at: stamp(),
    };
    cards.set(id, card);
    return touch(card, creatorCards);
  }

  /** 说一句就改：把这句话写进内容里，方便断言；几个关键词用来演示失败、没配好字色。 */
  function assist({ target, ask, current, issues }: AssistAdvancedCardRequest) {
    if (ask.includes('改不成'))
      return new AdvancedCardFailure(
        502,
        ADVANCED_ASSIST_FAILED,
        '这次没改成，原内容没动，换个说法再试一次'
      );
    if (target === 'guide')
      return { content: current ? `${current}\n<p>${ask}</p>` : `<h1>${ask}</h1>` };
    const color = issues.length && !ask.includes('修不好') ? '#222222' : '#f4ead2';
    const bubble = `.bd-ai-msg { background: #fffaf0; color: ${ask.includes('浅底') ? color : '#3a2f23'}; }`;
    return {
      content: `${current.replace(/\.bd-ai-msg .*\n?/g, '')}\n${bubble} /* ${ask} */`.trim(),
    };
  }

  /** 不是高级创作的接口返回 undefined。 */
  function handle(
    method: string,
    path: string,
    body: unknown,
    creatorCards: Map<string, CreatorCharacter>
  ): unknown {
    if (!path.startsWith('/api/advanced-cards')) return undefined;
    if (path === '/api/advanced-cards/import' && method === 'POST')
      return importCard(body, creatorCards);
    if (path === '/api/advanced-cards' && method === 'POST') {
      const { id } = CreateAdvancedCardSchema.parse(body);
      return { card: open(id, emptyAdvancedCardContent(), 'blank', creatorCards) };
    }
    const match = path.match(
      /^\/api\/advanced-cards\/([^/]+)(?:\/(image-transfers|visibility|publish|assist))?$/
    );
    const card = match ? cards.get(match[1]!) : undefined;
    if (!match || !card) return new AdvancedCardFailure(404, 'NOT_FOUND', '角色或图片已不可用');
    if (match[2] === 'image-transfers') {
      const { url } = TransferAdvancedImageSchema.parse(body);
      if (url.includes('broken'))
        return new AdvancedCardFailure(
          422,
          ADVANCED_IMAGE_UNAVAILABLE,
          '这张图片没能存下来，请换一张'
        );
      const last = [...url].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 0xffffff, 7);
      const asset_id = `40000000-0000-4000-8000-${last.toString(16).padStart(12, '0')}`;
      return { asset_id, image_url: `${api}/assets/scene.svg?tone=1` };
    }
    if (match[2] === 'assist') return assist(AssistAdvancedCardSchema.parse(body));
    if (method === 'GET') return { card };
    const revision =
      match[2] === 'visibility' || match[2] === 'publish'
        ? PublishAdvancedCardSchema.parse(body)
        : SaveAdvancedCardSchema.parse(body);
    if (revision.expected_revision !== card.revision)
      return new AdvancedCardFailure(409, 'CONFLICT', '这份角色已更新，请重新加载后再操作');
    if ('content' in revision) card.content = revision.content;
    else card.visibility = revision.visibility;
    if (match[2] === 'publish') {
      if (advancedPublishMissingFields(card.content).length)
        return new AdvancedCardFailure(400, 'BAD_REQUEST', '还有必填项没填');
      card.state = 'ready';
    }
    card.revision += 1;
    return { card: touch(card, creatorCards) };
  }

  /** 外壳资料：没有开场白，头像用封面 */
  function detailOf<T extends { id: string; name: string; description: string; greeting: string }>(
    id: string,
    base: T
  ): T | undefined {
    const info = cards.get(id)?.content.info;
    return info && { ...base, id, name: info.title, description: info.summary, greeting: '' };
  }

  const sessionCard = (session: ChatSession | undefined) =>
    session?.card_format === 'advanced' ? cards.get(session.character_id) : undefined;

  /** 高级卡的新对话没有角色先说的话；不是高级卡返回 undefined。 */
  function openConversation(characterId: string, base: ChatSession): ChatSession | undefined {
    const card = cards.get(characterId);
    if (!card) return undefined;
    return {
      ...base,
      id: randomUUID(),
      character_id: characterId,
      title: card.content.info.title,
      card_format: 'advanced',
      message_count: 0,
      last_message_preview: null,
    };
  }

  const settingsOf = (sessionId: string): AdvancedChatSettings =>
    settings.get(sessionId) ?? {
      ...emptyAdvancedModelParams(),
      system_prompt: '',
      pre_prompt: '',
      post_prompt: '',
    };

  function handleChat(method: string, path: string, body: unknown, sessions: ChatSession[]) {
    if (path === '/api/v1/advanced-chat-preferences' && method === 'PATCH') {
      playerParams = { ...playerParams, ...PatchAdvancedChatPreferencesSchema.parse(body) };
      return { player_params: playerParams };
    }
    const match = path.match(
      /^\/api\/v1\/conversations\/([^/]+)\/advanced-(view|settings|world-book)$/
    );
    const session = sessions.find(({ id }) => id === match?.[1]);
    const card = sessionCard(session);
    if (!match || !session || !card) return undefined;
    if (match[2] === 'settings' && method === 'PATCH') {
      const saved = {
        ...settingsOf(match[1]!),
        ...PatchAdvancedChatSettingsSchema.parse(body),
      };
      settings.set(match[1]!, saved);
      return { settings: saved };
    }
    if (match[2] === 'world-book' && method === 'PUT') {
      const { entries } = PutAdvancedChatWorldBookSchema.parse(body);
      worldBooks.set(match[1]!, entries);
      return { world_book: entries };
    }
    const { display, prompt, info } = card.content;
    const chat = settingsOf(match[1]!);
    const mods = modsIn(session);
    const view: AdvancedChatView = {
      title: info.title,
      guide_html: display.guide_html,
      openings: display.openings,
      shortcut_commands: display.shortcut_commands,
      custom_css: display.custom_css,
      origin: display.origin ?? null,
      mod_css: mods.css,
      mod_count: mods.count,
      background_url:
        mods.background || display.background_mobile ? `${api}/assets/scene.svg?tone=1` : null,
      display_rules: [...prompt.text_rules, ...mods.rules],
      recommended_model: display.recommended_model,
      settings: chat,
      world_book: worldBooks.get(match[1]!) ?? [],
      player_params: playerParams,
      card_params: { ...prompt.model_params, ...mods.params },
    };
    return { view };
  }

  /** 「照着回复：」后面的内容原样当作回复，按小段发出来，用来验证边写边显示。 */
  function reply(session: ChatSession, input: string, continues: boolean): string[] | undefined {
    if (!sessionCard(session)) return undefined;
    const content = continues
      ? '接着写的新内容。'
      : (input.split('照着回复：')[1] ??
        (input ? `收到第一句：${input.slice(0, 30)}` : '雨停了，剧情继续。'));
    return content.match(/[\s\S]{1,14}/g) ?? [content];
  }

  return {
    handle,
    handleChat,
    titleOf: (id: string) => cards.get(id)?.content.info.title,
    detailOf,
    openConversation,
    reply,
    owns: (sessionId: string, sessions: ChatSession[]) =>
      Boolean(sessionCard(sessions.find((session) => session.id === sessionId))),
    opening: (session: ChatSession, index: unknown) => {
      const opening =
        typeof index === 'number'
          ? sessionCard(session)?.content.display.openings[index]
          : undefined;
      return opening && advancedOpeningText(opening);
    },
    imports,
    reset: () => {
      cards.clear();
      settings.clear();
      worldBooks.clear();
      playerParams = emptyAdvancedModelParams();
      imports.length = 0;
    },
  };
}
