import { parseCreatorCoverReturn, type CreatorAssistantPageKind } from '@miniapp/shared';

const EDIT_CARD_RE = /^\/creation\/characters\/[^/]+\/edit\/?$/;
const TEST_CHAT_RE = /^\/chat\/[^/]+\/test\/?$/;
const WISH_DETAIL_RE = /^\/wishes\/[^/]+\/?$/;
const ADVANCED_EDIT_RE = /^\/creation\/advanced\/[^/]+\/?$/;
const MOD_EDIT_RE = /^\/creation\/mods\/[^/]+\/?$/;
const COVER_STUDIO_RE = /^\/create\/studio\/[^/]+\/?$/;

/**
 * 写卡助手仅在创作闭环相关页面（角色卡、大世界卡、MOD）显示；大厅、普通聊天、小说、短剧、VIP、个人中心等无关页面返回 null。
 */
export function resolveCreatorAssistantPage(
  pathname: string | null | undefined,
  creatorReturnParam?: string | null
): CreatorAssistantPageKind | null {
  if (!pathname) return null;
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;

  if (clean === '/creation') return 'creation_hub';
  if (clean === '/creation/characters/new') return 'editor_new';
  if (EDIT_CARD_RE.test(clean)) return 'editor_edit';
  if (clean === '/creation/advanced/import') return 'advanced_import';
  if (ADVANCED_EDIT_RE.test(clean)) return 'advanced_editor';
  if (clean === '/creation/mods') return 'mod_market';
  if (MOD_EDIT_RE.test(clean)) return 'mod_editor';
  if (clean === '/creation/data') return 'analytics';
  if (TEST_CHAT_RE.test(clean)) return 'test_chat';
  if (clean === '/wishes' || WISH_DETAIL_RE.test(clean)) return 'wishes';
  if (COVER_STUDIO_RE.test(clean) && parseCreatorCoverReturn(creatorReturnParam)) {
    return 'cover_studio';
  }
  return null;
}

/** 规范化手册内相对链接（如从 03-background-and-preset/index.md 跳 ../05-status-bar/index.md）。 */
export function resolveManualRelativePath(currentDocPath: string, href: string): string | null {
  const cleanHref = href.trim();
  if (!cleanHref || /^(https?:|mailto:|tel:|#)/i.test(cleanHref)) return null;
  const [rawPath] = cleanHref.split('#');
  if (!rawPath) return null;

  const baseSegments = currentDocPath.includes('/') ? currentDocPath.split('/').slice(0, -1) : [];
  const nextSegments = rawPath.startsWith('/') ? [] : [...baseSegments];
  for (const part of rawPath.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (nextSegments.length === 0) return null;
      nextSegments.pop();
    } else {
      nextSegments.push(part);
    }
  }
  return nextSegments.length ? nextSegments.join('/') : null;
}
