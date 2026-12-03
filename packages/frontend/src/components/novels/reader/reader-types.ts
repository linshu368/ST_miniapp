import type { ReaderSettings } from '@/stores/novel-reader-store';

/** 阅读视图的起点：每次跳章 seq +1，视图据此重新定位 */
export interface ReaderStart {
  chapter: number;
  position: number;
  seq: number;
}

export interface ReaderViewProps {
  novelId: string;
  chapterCount: number;
  start: ReaderStart;
  settings: ReaderSettings;
  /** 顶栏底栏展开着：上下滚动的位置滑块随之常驻 */
  chromeVisible: boolean;
  /** 当前读到的章与章内位置（0–1） */
  onLocation: (chapter: number, position: number) => void;
  /** 用户开始往下读：收起菜单 */
  onReading: () => void;
  /** 点屏幕中间：呼出 / 收起菜单 */
  onTapCenter: () => void;
  onExit: () => void;
  /** 跳到某一章开头 */
  onJump: (chapter: number) => void;
  onNotice: (message: string) => void;
  /** 付费书只能试读时才有：试读末尾显示入口，读到末尾通知一次（自动弹解锁弹窗） */
  paywall: ReaderPaywall | null;
}

export interface ReaderPaywall {
  open: () => void;
  reachedEnd: () => void;
}
