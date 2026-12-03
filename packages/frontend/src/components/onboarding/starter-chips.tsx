'use client';

import { useState } from 'react';
import { SendHorizontal, Sparkles, X } from 'lucide-react';
import { useStarterChipsQuery } from '@/lib/api/onboarding';

export function StarterChipsGuide({
  characterId,
  characterName,
  messageId,
  turnIndex,
  assistantText,
  disabled,
  onSelect,
  onDismiss,
}: {
  characterId: string;
  characterName: string;
  messageId: string;
  turnIndex: number;
  assistantText: string;
  disabled: boolean;
  onSelect: (text: string) => void;
  onDismiss: () => void;
}) {
  const [pickedMessageId, setPickedMessageId] = useState<string | null>(null);
  const query = useStarterChipsQuery(
    {
      character_id: characterId,
      message_id: messageId,
      turn_index: turnIndex,
      character_name: characterName || '角色',
      assistant_text: assistantText.slice(-1400),
    },
    !disabled && pickedMessageId !== messageId
  );

  if (pickedMessageId === messageId) return null;
  const chips = query.data?.chips ?? [];
  if (!query.isPending && chips.length === 0) return null;

  return (
    <aside
      aria-label="快捷接戏建议"
      className="mx-6 mb-3 mt-1 rounded-2xl border border-primary/20 bg-primary/[0.045] px-3.5 pb-3 pt-2 min-[521px]:mx-auto min-[521px]:max-w-[620px]"
    >
      <div className="flex items-center gap-1.5">
        <Sparkles className="size-3.5 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1 text-[12px] font-medium text-foreground">
          {turnIndex === 0 ? '点一句直接开聊，或自己输入' : '试试这样推进剧情'}
        </p>
        <button
          type="button"
          aria-label="收起快捷建议"
          onClick={onDismiss}
          className="-mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </div>
      <div className="mt-1.5 flex flex-col gap-1.5">
        {query.isPending
          ? [0, 1, 2].map((idx) => (
              <div
                key={idx}
                className="h-10 animate-pulse rounded-xl bg-primary/[0.08]"
                aria-hidden
              />
            ))
          : chips.map((chip) => (
              <button
                key={chip}
                type="button"
                disabled={disabled}
                onClick={() => {
                  setPickedMessageId(messageId);
                  onSelect(chip);
                }}
                className="flex min-h-10 w-full items-center gap-2 rounded-xl border border-primary/20 bg-card/85 px-3 py-2 text-left text-[13px] leading-snug text-foreground transition-colors hover:border-primary/45 active:bg-primary/10 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">{chip}</span>
                <SendHorizontal className="size-3.5 shrink-0 text-primary/80" aria-hidden />
              </button>
            ))}
      </div>
    </aside>
  );
}
