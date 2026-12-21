'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { WandSparkles } from 'lucide-react';

import { useCharacterMySettingsQuery } from '@/lib/api/character-persona';
import { useCharacterStatusBarQuery } from '@/lib/api/status-bar';
import { useHasGuestChat } from '@/lib/auth/session';
import { cn } from '@/lib/utils';
import { useChatPureModeStore } from '@/stores/chat-pure-mode-store';
import { useChatEnrichReady } from './chat-entry-readiness';

const ChatToolsPanel = dynamic(
  () => import('./chat-tools-panel').then((module) => module.ChatToolsPanel),
  { ssr: false }
);

/**
 * 对话页进入空闲波次后提前备好工具箱：先把关着的面板挂上（下载代码并让懒加载组件就绪），
 * 再取「对话设置」一打开就要显示的人设、状态栏。只预下载代码不够：懒加载组件头一次渲染
 * 仍会挂起一下，React 要再等 300ms 才露出内容。游客没有这些设置，不预备。
 */
function usePrepareToolsPanel(characterId: string) {
  const enrichReady = useChatEnrichReady();
  const guestChat = useHasGuestChat();
  const ready = enrichReady && !guestChat;
  useCharacterMySettingsQuery(characterId, ready);
  useCharacterStatusBarQuery(characterId, ready);
  return ready;
}

interface ChatToolsSheetProps {
  characterId: string;
  /** 角色封面原图地址，界面设置里可直接当背景 */
  coverSource: string | null;
}

/**
 * 工具按钮留在输入区关键路径，面板内容在对话页空闲后（或首次点开时）再下载。
 * 沿用原本的水晶棒图标：两层输入卡片里加一圈细描边，和旁边的深度思考胶囊区分“抽屉入口 / 开关”；
 * 纯净模式外层已有圆形浮卡，按钮自身不重复描边。
 */
export function ChatToolsSheet({ characterId, coverSource }: ChatToolsSheetProps) {
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const pure = useChatPureModeStore((state) => state.enabled);
  const prepared = usePrepareToolsPanel(characterId);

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

      {loaded || prepared ? (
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
