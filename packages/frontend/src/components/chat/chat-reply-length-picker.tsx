'use client';
import { Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { useChatReplyPreferences } from './use-chat-reply-preferences';

type Model = ReturnType<typeof useChatReplyPreferences>;

/** 回复长度：和标题同一行，几道横线代表长短，省出高度让前三项一屏看全。 */
export function ChatReplyLengthPicker({ model }: { model: Model }) {
  const {
    query,
    config,
    wordCountTiers,
    lengthOptions,
    activeWordCount,
    pendingWordCount,
    changeWordCount,
  } = model;

  return (
    <section aria-label="回复长度" className="flex min-w-0 items-center gap-3 py-3 first:pt-1">
      <h3 className="shrink-0 text-[13px] font-semibold text-foreground">回复长度</h3>
      {query.isPending && !config ? (
        <p
          className="flex min-h-[34px] items-center gap-1.5 text-[11px] text-muted-foreground"
          role="status"
        >
          <Loader2 className="size-3.5 animate-spin" aria-hidden />
          加载偏好中
        </p>
      ) : !config || !wordCountTiers ? (
        <div className="flex min-h-[34px] flex-1 items-center justify-between gap-2 text-[11px]">
          <p className="text-muted-foreground" role="alert">
            偏好加载失败
          </p>
          <button
            type="button"
            disabled={query.isFetching}
            onClick={() => void query.refetch()}
            className="rounded-lg px-2 py-1 text-primary hover:bg-primary/10 disabled:opacity-50"
          >
            {query.isFetching ? '重试中…' : '重试'}
          </button>
        </div>
      ) : lengthOptions.length === 0 ? (
        <p className="text-[11px] text-muted-foreground">这里暂时没有可选的档位</p>
      ) : (
        <div
          className="grid min-w-0 flex-1 gap-1.5"
          style={{
            gridTemplateColumns: `repeat(${wordCountTiers.layout.columns}, minmax(0, 1fr))`,
          }}
        >
          {lengthOptions.map((option, index) => {
            const active = option.id === activeWordCount;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={active}
                aria-busy={option.id === pendingWordCount}
                disabled={pendingWordCount !== null}
                onClick={() => changeWordCount(option.id)}
                className={cn(
                  'flex h-[34px] min-w-0 items-center justify-center gap-[5px] rounded-[10px] border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 disabled:cursor-wait',
                  active
                    ? 'border-primary/50 bg-primary/10 dark:bg-primary/[0.14]'
                    : 'border-transparent bg-foreground/[0.045]'
                )}
              >
                <LengthLines count={Math.min(index + 1, 4)} active={active} />
                <span
                  className={cn(
                    'truncate text-xs',
                    active ? 'font-semibold text-primary' : 'font-medium text-muted-foreground'
                  )}
                >
                  {option.ui_label}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </section>
  );
}

function LengthLines({ count, active }: { count: number; active: boolean }) {
  return (
    <span className="flex h-3.5 w-[11px] shrink-0 flex-col justify-center gap-0.5" aria-hidden>
      {Array.from({ length: count }, (_, index) => (
        <i
          key={index}
          className={cn(
            'block h-0.5 rounded-[1px]',
            active ? 'bg-primary' : 'bg-muted-foreground/55',
            count > 1 && index === count - 1 ? 'w-[62%]' : 'w-full'
          )}
        />
      ))}
    </span>
  );
}
