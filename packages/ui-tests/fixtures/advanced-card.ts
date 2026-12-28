import {
  ADVANCED_IMAGE_UNAVAILABLE,
  ADVANCED_IMPORT_UNRECOGNIZED,
  ImportAdvancedCardSchema,
  PublishAdvancedCardSchema,
  SaveAdvancedCardSchema,
  TransferAdvancedImageSchema,
  advancedImageAssetId,
  emptyAdvancedCardContent,
  emptyCharacterDraft,
  type AdvancedCard,
  type AdvancedImportNote,
  type CreatorCharacter,
} from '@miniapp/shared';

/**
 * 高级创作的本地预览：只认最简单的作品文件，字段取标题、引导页、图片和开场白。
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

export function createAdvancedCardFixture(api: string, ownerId: string) {
  const cards = new Map<string, AdvancedCard>();
  /** 每次导入请求的编号；断言重试没有换编号 */
  const imports: string[] = [];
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
        '没认出这个文件，请选春水、风月或酒馆导出的角色卡'
      );
    const assets = object(source.assets);
    const content = emptyAdvancedCardContent();
    content.info.title = text(source.title);
    content.display.guide_html = text(source.description);
    content.display.cover = text(object(assets.cover).desktop);
    content.display.background_mobile = text(object(assets.background).mobile);
    const notes: AdvancedImportNote[] = Array.isArray(source.cg)
      ? [{ kind: 'cg', count: source.cg.length }]
      : [];
    const card = cards.get(id) ?? {
      id,
      revision: 1,
      state: 'draft' as const,
      visibility: 'private' as const,
      import_source: 'chunshui' as const,
      content,
      image_urls: {},
      created_at: stamp(),
      updated_at: stamp(),
    };
    cards.set(id, card);
    return { card: touch(card, creatorCards), notes };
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
    const match = path.match(/^\/api\/advanced-cards\/([^/]+)(?:\/(image-transfers|visibility))?$/);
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
    if (method === 'GET') return { card };
    const revision =
      match[2] === 'visibility'
        ? PublishAdvancedCardSchema.parse(body)
        : SaveAdvancedCardSchema.parse(body);
    if (revision.expected_revision !== card.revision)
      return new AdvancedCardFailure(409, 'CONFLICT', '这份角色已更新，请重新加载后再操作');
    if ('content' in revision) card.content = revision.content;
    else card.visibility = revision.visibility;
    card.revision += 1;
    return { card: touch(card, creatorCards) };
  }

  return {
    handle,
    imports,
    reset: () => {
      cards.clear();
      imports.length = 0;
    },
  };
}
