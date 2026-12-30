'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ADVANCED_ASSIST_LIMITS, type AdvancedAssistTarget } from '@miniapp/shared';
import type { StageIssue } from '@/lib/advanced-card/stage-inspect';
import { assistAdvancedCard } from '@/lib/api/advanced-cards';
import type { AdvancedEditorModel } from './use-advanced-editor';

export const EDIT_VIEWS = ['表单', '预览'] as const;
export type EditView = (typeof EDIT_VIEWS)[number];

const FIELD = { guide: 'guide_html', css: 'custom_css' } as const;
const NOTES: Record<StageIssue['kind'], string> = {
  day: '白天有些字可能看不清',
  night: '夜间有些字可能看不清',
  overflow: '页面可能会左右滑动',
  covered: '有按钮可能点不到',
};
const KEEP_CHANGES = 20;
/** 停手这么久再替作者量一遍 */
const CHECK_DELAY_MS = 1_200;

interface Change {
  ask: string;
  before: string;
  after: string;
}
interface Slot {
  view: EditView;
  text: string;
  busy: boolean;
  error: string;
  /** 改好了但还有没解决的地方 */
  note: string;
  /** 作者自己手写之后量出来的问题 */
  warning: string;
  changes: Change[];
}
const EMPTY: Slot = {
  view: '表单',
  text: '',
  busy: false,
  error: '',
  note: '',
  warning: '',
  changes: [],
};

export interface CardAssist extends Omit<Slot, 'changes'> {
  /** 当前内容就是上一句改出来的，可以撤回；作者自己动过以后就不能了，免得把手改的也撤掉 */
  canUndo: boolean;
  setView: (view: EditView) => void;
  setText: (text: string) => void;
  say: () => void;
  undo: () => void;
}

interface Inspection {
  id: number;
  css: string;
  done: (issues: StageIssue[]) => void;
}

/**
 * 「说一句就改」：引导页和美化各记各的。放在编辑页最外层，等的时候去别的栏目看看也不会断；
 * 离开编辑页就取消。美化改完先自己量一遍，有新问题带回去再改一次，最后一次性换上。
 */
export function useCardAssist(editor: AdvancedEditorModel, checkHandWritten: boolean) {
  const [slots, setSlots] = useState<Record<AdvancedAssistTarget, Slot>>({
    guide: EMPTY,
    css: EMPTY,
  });
  const [inspection, setInspection] = useState<Inspection | null>(null);
  const inspections = useRef(0);
  const leaving = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    leaving.current = controller;
    return () => controller.abort();
  }, []);

  const patch = useCallback(
    (target: AdvancedAssistTarget, value: Partial<Slot>) =>
      setSlots((all) => ({ ...all, [target]: { ...all[target], ...value } })),
    []
  );
  const inspect = useCallback(
    (css: string) =>
      new Promise<StageIssue[]>((resolve) =>
        setInspection({
          // 上一次刚结束就开始下一次时，编号不同才会重新画、重新量
          id: (inspections.current += 1),
          css,
          done: (issues) => {
            setInspection(null);
            resolve(issues);
          },
        })
      ),
    []
  );

  const content = editor.content.display;
  // 自己手写美化时，字看不清、撑破这些也提醒一声；刚打开时不查
  const css = content.custom_css;
  const checked = useRef(css);
  const { busy } = slots.css;
  useEffect(() => {
    if (!checkHandWritten || busy || checked.current === css) return;
    const timer = window.setTimeout(() => {
      checked.current = css;
      void inspect(css).then(([issue]) =>
        patch('css', { warning: issue ? NOTES[issue.kind] : '' })
      );
    }, CHECK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [checkHandWritten, busy, css, inspect, patch]);
  const lastChange = (target: AdvancedAssistTarget) => {
    const change = slots[target].changes.at(-1);
    return change?.after === content[FIELD[target]] ? change : undefined;
  };

  const say = async (target: AdvancedAssistTarget) => {
    const slot = slots[target];
    const ask = slot.text.trim();
    const signal = leaving.current?.signal;
    if (!ask || slot.busy || !signal) return;
    const before = content[FIELD[target]];
    const earlier = lastChange(target)
      ? slot.changes.slice(-ADVANCED_ASSIST_LIMITS.earlierAsks).map((change) => change.ask)
      : [];
    patch(target, {
      busy: true,
      text: '',
      error: '',
      note: '',
      warning: '',
      ...(before.trim() ? { view: '预览' } : {}),
    });
    const request = async (current: string, issues: string[]) =>
      (await assistAdvancedCard(editor.id, { target, ask, earlier, current, issues }, signal))
        .content;
    try {
      // 刚新建、还没存过的卡，服务端还没有
      if (!editor.card && !(await editor.flush())) throw new Error('没保存上，请重试');
      const known = target === 'css' ? inspect(before) : null;
      let after = await request(before, []);
      let note = '';
      if (known) ({ after, note } = await checkLook(after, await known, inspect, request));
      if (signal.aborted) return;
      if (editor.session.getState().content.display[FIELD[target]] !== before)
        throw new Error('内容刚换过，没有改上，再说一次');
      editor.patchDisplay({ [FIELD[target]]: after });
      // 这份刚量过，别再量一次把结论冲掉
      if (target === 'css') checked.current = after;
      patch(target, {
        busy: false,
        note,
        view: '预览',
        changes: [...slot.changes, { ask, before, after }].slice(-KEEP_CHANGES),
      });
    } catch (cause) {
      if (signal.aborted) return;
      const error = cause instanceof Error ? cause.message : '这次没改成，再试一次';
      patch(target, { busy: false, text: ask, error });
    }
  };

  const undo = (target: AdvancedAssistTarget) => {
    const change = lastChange(target);
    if (!change || slots[target].busy) return;
    editor.patchDisplay({ [FIELD[target]]: change.before });
    patch(target, { note: '', error: '', changes: slots[target].changes.slice(0, -1) });
  };

  const assist = (target: AdvancedAssistTarget): CardAssist => ({
    ...slots[target],
    canUndo: Boolean(lastChange(target)) && !slots[target].busy,
    setView: (view) => patch(target, { view }),
    setText: (text) => patch(target, { text, error: '' }),
    say: () => void say(target),
    undo: () => undo(target),
  });
  return { guide: assist('guide'), look: assist('css'), inspection };
}

export type CardAssists = ReturnType<typeof useCardAssist>;

/** 只管这次改动新带来的问题；作者原来就这样的地方不动。 */
async function checkLook(
  after: string,
  known: StageIssue[],
  inspect: (css: string) => Promise<StageIssue[]>,
  request: (current: string, issues: string[]) => Promise<string>
): Promise<{ after: string; note: string }> {
  const keys = new Set(known.map((issue) => issue.key));
  const added = async (css: string) => (await inspect(css)).filter((issue) => !keys.has(issue.key));
  let issues = await added(after);
  if (!issues.length) return { after, note: '' };
  const texts = issues
    .slice(0, ADVANCED_ASSIST_LIMITS.issues)
    .map((issue) => issue.text.slice(0, ADVANCED_ASSIST_LIMITS.issueChars));
  // 没修成也不算失败：第一次改好的照样给作者，只是把问题说出来
  const fixed = await request(after, texts).catch(() => null);
  if (fixed !== null) {
    const left = await added(fixed);
    if (left.length < issues.length) [after, issues] = [fixed, left];
  }
  return { after, note: issues[0] ? NOTES[issues[0].kind] : '' };
}
