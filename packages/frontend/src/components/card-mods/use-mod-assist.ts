'use client';

import { useEffect, useRef, useState } from 'react';
import { ADVANCED_ASSIST_LIMITS, type CardModPrompts } from '@miniapp/shared';
import type { Assist } from '@/components/advanced-editor/assist-box';
import { assistCardMod } from '@/lib/api/card-mods';
import type { CardModEditorModel } from './use-card-mod-editor';

const KEEP_CHANGES = 20;

interface Written {
  prompts: CardModPrompts;
  title: string;
}
interface Change {
  ask: string;
  before: Written;
  after: Written;
}

const KEYS = ['system_prompt', 'pre_prompt', 'post_prompt'] as const;
const promptsOf = ({ content }: CardModEditorModel): CardModPrompts => {
  const { system_prompt, pre_prompt, post_prompt } = content.prompt;
  return { system_prompt, pre_prompt, post_prompt };
};
const same = (a: CardModPrompts, b: CardModPrompts) => KEYS.every((key) => a[key] === b[key]);

/** 说一句想要的效果，帮忙写进三种提示词；不满意接着说或撤回。离开就取消。 */
export function useModAssist(editor: CardModEditorModel): Assist {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<Change[]>([]);
  const leaving = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);
  const prompts = promptsOf(editor);
  // 自己动过以后就不能撤回了，免得把手写的也撤掉
  const last = changes.at(-1);
  const change = last && same(last.after.prompts, prompts) ? last : undefined;

  const titleNow = () => editor.session.getState().content.info.title;
  const put = ({ prompts: next, title }: Written) => {
    editor.patchPrompt(next);
    if (title !== titleNow()) editor.patchInfo({ title });
  };
  const say = async () => {
    const ask = text.trim();
    const signal = leaving.current?.signal;
    if (!ask || busy || !signal) return;
    const before = { prompts, title: editor.content.info.title };
    const earlier = change
      ? changes.slice(-ADVANCED_ASSIST_LIMITS.earlierAsks).map((one) => one.ask)
      : [];
    setBusy(true);
    setText('');
    setError('');
    try {
      const { title, ...next } = await assistCardMod({ ask, earlier, current: prompts }, signal);
      if (signal.aborted) return;
      // 等的时候自己又写了几个字：不拿写好的盖掉
      if (!same(editor.session.getState().content.prompt, before.prompts))
        throw new Error('内容刚改过，没有写上，再说一次');
      // 名字还是自动起的那个才换；自己起过的不动
      const rename = title && editor.autoTitle && titleNow() === before.title;
      const after = { prompts: next, title: rename ? title : titleNow() };
      put(after);
      setChanges((all) => [...all, { ask, before, after }].slice(-KEEP_CHANGES));
    } catch (cause) {
      if (signal.aborted) return;
      setText(ask);
      setError(cause instanceof Error ? cause.message : '这次没写成，再试一次');
    }
    setBusy(false);
  };
  const undo = () => {
    if (!change || busy) return;
    put(change.before);
    setChanges((all) => all.slice(0, -1));
  };
  return {
    text,
    busy,
    error,
    note: '',
    warning: '',
    canUndo: Boolean(change) && !busy,
    setText: (next) => {
      setText(next);
      setError('');
    },
    say: () => void say(),
    undo,
  };
}
