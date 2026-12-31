'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { AdvancedImageSlot, CardModContent } from '@miniapp/shared';
import {
  EditorSession,
  type EditableItem,
  type EditorApi,
} from '@/lib/advanced-card/editor-session';
import { readLocal, writeLocal } from './local-settings';

const AUTO_SAVE_KEY = 'advanced-editor:auto-save';

type Prompt = CardModContent['prompt'];
type Display = CardModContent['display'];

/**
 * 编辑世界书、文本规则、参数、背景这些栏目要的东西。卡和 MOD 的编辑页都给得出这一份，
 * 所以这些栏目只写一遍，两边不会改一处漏一处。
 */
export interface ContentEditor {
  id: string;
  /** 只看得到卡和 MOD 都有的部分 */
  content: CardModContent;
  patchPrompt: (value: Partial<Prompt>) => void;
  patchDisplay: (value: Partial<Display>) => void;
  /** 从最新内容改；传给每一行的回调用它，不会因为内容变了就换一个 */
  changePrompt: (recipe: (prompt: Prompt) => Partial<Prompt>) => void;
  flush: () => Promise<boolean>;
}
/** 编辑图片要的东西；有哪几个图位由各自决定。 */
export interface ImageEditor {
  id: string;
  images: Partial<Record<AdvancedImageSlot, string>>;
  /** 不写就用卡的叫法 */
  imageNames?: Partial<Record<AdvancedImageSlot, string>>;
  setImage: (slot: AdvancedImageSlot, ref: string) => void;
  imageUrls: Record<string, string>;
  addImageUrl: (assetId: string, url: string) => void;
  transferImage: (url: string) => Promise<{ asset_id: string; image_url: string }>;
  /** 去生图页之后回到哪里 */
  returnPath: string;
  flush: () => Promise<boolean>;
}

interface Item extends EditableItem {
  content: { prompt: object; display: object; info: object };
  image_urls: Record<string, string>;
}

/** 内容、自动保存、图片地址：卡和 MOD 编辑页共用的一半。 */
export function useEditorSession<T extends Item>(
  id: string,
  latest: T | null,
  options: { api: EditorApi<T>; blank: () => T['content']; onSaved: (item: T) => void }
) {
  type Content = T['content'];
  const [autoSave, setAutoSave] = useState(() => readLocal(AUTO_SAVE_KEY) !== 'off');
  const [session] = useState(
    () => new EditorSession<T>(id, latest, options.api, autoSave, options.onSaved, options.blank())
  );
  const state = useSyncExternalStore(session.subscribe, session.getState, session.getState);
  // 上传、转存后先用接口给的地址；存好以后服务端返回的地址里也会有
  const [addedUrls, setAddedUrls] = useState<Record<string, string>>({});

  useEffect(() => {
    if (latest) session.offer(latest);
  }, [latest, session]);

  // 切到后台、离开页面时马上存；断网没存上的，恢复联网后自动补存
  useEffect(() => {
    const save = () => void session.saveNow();
    const onVisibility = () => document.visibilityState === 'hidden' && save();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', save);
    window.addEventListener('online', save);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('online', save);
      save();
    };
  }, [session]);

  const actions = useMemo(() => {
    const change =
      <K extends 'info' | 'prompt' | 'display'>(key: K) =>
      (recipe: (part: Content[K]) => Partial<Content[K]>) =>
        session.update((content: Content) => ({
          ...content,
          [key]: { ...content[key], ...recipe(content[key]) },
        }));
    const patch =
      <K extends 'info' | 'prompt' | 'display'>(key: K) =>
      (value: Partial<Content[K]>) =>
        change(key)(() => value);
    return {
      session,
      flush: session.flush,
      changePrompt: change('prompt'),
      patchInfo: patch('info'),
      patchPrompt: patch('prompt'),
      patchDisplay: patch('display'),
      addImageUrl: (assetId: string, url: string) =>
        setAddedUrls((current) => ({ ...current, [assetId]: url })),
      changeAutoSave: (on: boolean) => {
        setAutoSave(on);
        session.setAutoSave(on);
        writeLocal(AUTO_SAVE_KEY, on ? null : 'off');
      },
    };
  }, [session]);

  return useMemo(
    () => ({
      ...state,
      ...actions,
      id,
      autoSave,
      imageUrls: { ...addedUrls, ...state.item?.image_urls },
    }),
    [state, actions, id, autoSave, addedUrls]
  );
}
