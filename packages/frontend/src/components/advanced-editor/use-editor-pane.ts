import { useCallback, useState } from 'react';
import { currentClientSurface } from '@/lib/policy/defaults';
import type { EditorTab } from './editor-places';
import { readLocal, writeLocal } from './local-settings';
import type { Device } from './stage-preview';

export type PaneView = '引导页' | '对话页' | '试聊' | '笔记';

const WIDTH_KEY: Record<Device, string> = {
  phone: 'advanced-editor:pane-width',
  desktop: 'advanced-editor:pane-width-desktop',
};
const HIDDEN_KEY = 'advanced-editor:pane-hidden';
/** 预览按 390 宽的手机画，再加两边留白，正好不用缩小 */
export const PANE = { width: 446, min: 340, editor: 560 };
/** 放得下编辑和预览才并排，否则预览收起来，点按钮再滑出 */
const SPLIT_FROM = PANE.editor + PANE.min + 100;

/** 栏目换到引导页、美化时，右边跟着换到对应的画面；别的栏目保持原样，正在试聊就继续聊。 */
export const PANE_VIEW_OF: Partial<Record<EditorTab, PaneView>> = {
  '引导页 HTML': '引导页',
  平台美化: '对话页',
};

/** suggested：现在这个栏目配哪个画面，没有就不动 */
export function useEditorPane(suggested: PaneView | undefined, room: number) {
  const [view, setView] = useState<PaneView>(suggested ?? '对话页');
  const [device, setDevice] = useState<Device>('phone');
  const [wanted, setWanted] = useState<Record<Device, number | null>>(() => ({
    phone: Number(readLocal(WIDTH_KEY.phone)) || null,
    desktop: Number(readLocal(WIDTH_KEY.desktop)) || null,
  }));
  const [hidden, setHidden] = useState(() => readLocal(HIDDEN_KEY) === '1');
  const [drawer, setDrawer] = useState(false);
  const split = room >= SPLIT_FROM;
  const max = Math.max(PANE.min, room - PANE.editor);

  const [last, setLast] = useState(suggested);
  if (last !== suggested) {
    setLast(suggested);
    if (suggested && view !== '试聊') setView(suggested);
  }

  // 电脑大小的预览要宽得多才看得清，两种大小各记各的宽度
  const sized: Device = view === '试聊' ? 'phone' : device;
  const width = wanted[sized] ?? (sized === 'desktop' ? max : PANE.width);
  const resize = useCallback(
    (next: number | null) => {
      setWanted((now) => ({ ...now, [sized]: next }));
      writeLocal(WIDTH_KEY[sized], next === null ? null : String(Math.round(next)));
    },
    [sized]
  );
  const toggle = useCallback(() => {
    if (!split) return setDrawer((open) => !open);
    setHidden((now) => {
      writeLocal(HIDDEN_KEY, now ? null : '1');
      return !now;
    });
  }, [split]);

  return {
    view,
    setView,
    device,
    setDevice,
    split,
    open: split ? !hidden : drawer,
    toggle,
    close: () => setDrawer(false),
    /** 存的是作者想要的宽度，窗口变窄时临时收一收，拉宽了再还原 */
    width: Math.min(max, Math.max(PANE.min, width)),
    max,
    resize,
    /** Telegram 里身份不走 Cookie，内嵌打不开，仍然跳转过去试聊 */
    canEmbedTest: currentClientSurface() === 'web',
  };
}

export type EditorPane = ReturnType<typeof useEditorPane>;
