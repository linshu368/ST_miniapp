'use client';

import { useEffect, useState, type ComponentType } from 'react';
import { ChevronLeft, ChevronRight, MessagesSquare, Mic, Image as ImageIcon } from 'lucide-react';
import type { UserPersona } from '@miniapp/shared';

import { PlayerAssistantAvatar } from '@/components/player-assistant/player-assistant-avatar';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useCharacterMySettingsQuery } from '@/lib/api/character-persona';
import { requireAccount } from '@/lib/auth/login-sheet';
import { useHasGuestChat } from '@/lib/auth/session';
import { useFeature } from '@/lib/policy/use-feature';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { usePlayerAssistantStore } from '@/stores/player-assistant-store';
import { ChatCharacterModules, ChatPersonaEditor } from './chat-character-settings';
import { ChatLookSettings, HIDE_WHILE_ADJUSTING, type AdjustingRow } from './chat-look-settings';
import { ChatReplyGuideModule } from './chat-reply-guide-module';
import { ChatStatusModule } from './chat-status-module';
import { ChatVoicePicker, ChatVoiceSettings } from './chat-voice-settings';
import { usePullDownToClose } from './use-pull-down-close';

type ToolsTab = 'chat' | 'voice' | 'look';
type ToolsPanel = 'voice' | 'persona' | null;

const PANEL_TITLES: Record<Exclude<ToolsPanel, null>, string> = {
  voice: '默认声音',
  persona: '人设',
};

const PANEL_DESCRIPTIONS: Record<Exclude<ToolsPanel, null>, string> = {
  voice: '选择角色说话的声音',
  persona: '新建或编辑主角人设',
};

const TABS: { key: ToolsTab; label: string; icon: ComponentType<{ className?: string }> }[] = [
  { key: 'chat', label: '对话设置', icon: MessagesSquare },
  { key: 'voice', label: '语音设置', icon: Mic },
  { key: 'look', label: '界面设置', icon: ImageIcon },
];

interface ChatToolsPanelProps {
  characterId: string;
  coverSource: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ChatToolsPanel({
  characterId,
  coverSource,
  open,
  onOpenChange,
}: ChatToolsPanelProps) {
  const guestChat = useHasGuestChat();
  const [tab, setTab] = useState<ToolsTab>('chat');
  const [panel, setPanel] = useState<ToolsPanel>(null);
  // 编辑中的人设；null 表示新建。
  const [editingPersona, setEditingPersona] = useState<UserPersona | null>(null);
  const characterSettings = useCharacterMySettingsQuery(characterId, open);
  const [adjusting, setAdjusting] = useState<AdjustingRow>(null);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const looking = panel === null && tab === 'look';

  const close = () => onOpenChange(false);
  usePullDownToClose(scroller, close);
  useTelegramBackButton(open ? () => (panel === null ? close() : setPanel(null)) : null, 'dialog');

  useEffect(() => {
    if (open) return;
    const timer = window.setTimeout(() => {
      setPanel(null);
      setTab('chat');
    }, 200);
    return () => window.clearTimeout(timer);
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        ref={setScroller}
        side="bottom"
        data-adjusting={adjusting ?? undefined}
        // 调界面时背后的真实对话就是预览，不模糊也不压暗。
        overlayClassName={looking ? 'bg-transparent backdrop-blur-none' : undefined}
        className={cn(
          'chat-scroll-area group/tools max-h-[82vh] overflow-y-auto rounded-t-3xl border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] pt-5',
          adjusting && 'border-transparent bg-transparent shadow-none'
        )}
      >
        {panel === null ? (
          <>
            <ToolsHeader
              tab={tab}
              onTabChange={setTab}
              onOpenAssistant={() => {
                if (guestChat && !requireAccount('feature')) return;
                close();
                usePlayerAssistantStore.getState().openDrawer();
              }}
            />

            {tab === 'chat' ? (
              <div className="space-y-2.5">
                {/* 人设与补充设定直接展开在这里，省掉一次点进二级页 */}
                <ChatCharacterModules
                  characterId={characterId}
                  onEditPersona={(persona) => {
                    setEditingPersona(persona);
                    setPanel('persona');
                  }}
                />
                <ChatReplyGuideModule characterId={characterId} />
                <ChatStatusModule characterId={characterId} />
              </div>
            ) : tab === 'voice' ? (
              <ChatVoiceSettings onOpenVoicePicker={() => setPanel('voice')} />
            ) : (
              <ChatLookSettings
                characterId={characterId}
                coverSource={coverSource}
                adjusting={adjusting}
                onAdjustingChange={setAdjusting}
              />
            )}
          </>
        ) : (
          <>
            <div className="mb-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPanel(null)}
                aria-label="返回工具箱"
                className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors hover:text-foreground"
              >
                <ChevronLeft className="size-5" aria-hidden />
              </button>
              <SheetTitle className="text-[16px] font-bold text-foreground">
                {panel === 'persona'
                  ? editingPersona
                    ? '编辑人设'
                    : '新建人设'
                  : PANEL_TITLES[panel]}
              </SheetTitle>
            </div>
            <SheetDescription className="sr-only">{PANEL_DESCRIPTIONS[panel]}</SheetDescription>

            {panel === 'voice' ? (
              <ChatVoicePicker onPicked={() => setPanel(null)} />
            ) : (
              <ChatPersonaEditor
                key={editingPersona?.id ?? 'new'}
                characterId={characterId}
                persona={editingPersona}
                firstPersona={(characterSettings.data?.personas.length ?? 0) === 0}
                onDone={() => setPanel(null)}
              />
            )}
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}

/** 工具箱首页的标题、右上角全局 AI玩法助手入口与标签；调界面拖滑杆时整块隐去。 */
function ToolsHeader({
  tab,
  onTabChange,
  onOpenAssistant,
}: {
  tab: ToolsTab;
  onTabChange: (tab: ToolsTab) => void;
  onOpenAssistant: () => void;
}) {
  return (
    <div className={HIDE_WHILE_ADJUSTING}>
      <div aria-hidden className="mx-auto -mt-2 mb-3 h-1 w-9 rounded-full bg-muted-foreground/35" />
      <div className="flex items-center justify-between gap-3">
        <SheetTitle className="text-[16px] font-bold text-foreground">工具箱</SheetTitle>
        <button
          type="button"
          onClick={onOpenAssistant}
          className="inline-flex items-center gap-1.5 rounded-full border border-primary/35 bg-primary/10 py-1 pl-1 pr-2.5 text-[12px] font-semibold text-primary transition-colors hover:bg-primary/15 active:scale-95"
        >
          <span className="size-5 shrink-0 overflow-hidden rounded-full border border-primary/45 bg-[#211920]">
            <PlayerAssistantAvatar />
          </span>
          <span>AI玩法助手</span>
          <ChevronRight className="size-3.5 opacity-75" aria-hidden />
        </button>
      </div>
      <SheetDescription className="sr-only">角色设定和玩法</SheetDescription>
      <ToolsTabs tab={tab} onChange={onTabChange} />
    </div>
  );
}

function ToolsTabs({ tab, onChange }: { tab: ToolsTab; onChange: (tab: ToolsTab) => void }) {
  const voice = useFeature('chat.voice').enabled;
  const tabs = TABS.filter((item) => item.key !== 'voice' || voice);
  return (
    <div className="my-4 flex gap-1 rounded-full bg-muted p-1">
      {tabs.map((item) => (
        <button
          key={item.key}
          type="button"
          onClick={() => onChange(item.key)}
          className={cn(
            'flex flex-1 items-center justify-center gap-1.5 rounded-full py-2 text-[13px] font-medium transition-colors',
            tab === item.key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground'
          )}
        >
          <item.icon className="size-3.5" aria-hidden />
          {item.label}
        </button>
      ))}
    </div>
  );
}
