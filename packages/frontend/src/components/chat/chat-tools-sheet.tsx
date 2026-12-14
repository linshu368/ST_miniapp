'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { WandSparkles } from 'lucide-react';

import { cn } from '@/lib/utils';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';

const ChatToolsPanel = dynamic(
  () => import('./chat-tools-panel').then((module) => module.ChatToolsPanel),
  { ssr: false }
);

interface ChatToolsSheetProps {
  characterId: string;
  /** 角色封面原图地址，界面设置里可直接当背景 */
  coverSource: string | null;
}

/**
 * 工具按钮留在输入区关键路径，面板内容在用户首次打开时再下载。
 * 沿用原本的水晶棒图标：两层输入卡片里加一圈细描边，和旁边的深度思考胶囊区分“抽屉入口 / 开关”；
 * 纯净模式外层已有圆形浮卡，按钮自身不重复描边。
 */
export function ChatToolsSheet({ characterId, coverSource }: ChatToolsSheetProps) {
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const pure = useChatPureModeStore((state) => state.enabled);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setLoaded(true);
          setOpen(true);
        }}
        aria-label="工具箱"
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground active:scale-95',
          pure ? 'hover:bg-secondary' : 'border border-border/70 hover:bg-secondary/50'
        )}
      >
        <WandSparkles
          className={pure ? 'size-5' : 'size-[18px]'}
          strokeWidth={pure ? 2 : 1.8}
          aria-hidden
        />
      </button>

      {loaded ? (
        <ChatToolsPanel
          characterId={characterId}
          coverSource={coverSource}
          open={open}
          onOpenChange={setOpen}
        />
      ) : null}
    </>
  );
}
