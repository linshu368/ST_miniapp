'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { ScrollText } from 'lucide-react';
import type { GetCharacterMySettingsData } from '@miniapp/shared';
import {
  useCharacterMySettingsQuery,
  usePutCharacterMySettingsMutation,
} from '@/lib/api/character-persona';
import { cn } from '@/lib/utils';
import { ModuleCard, useFoldState } from './chat-character-settings';

type Guide = NonNullable<GetCharacterMySettingsData['reply_guide']>;

const HELP =
  '作者专为这张卡写的回复要求，开着时每轮回复都会参照。不合口味可以关掉，只影响你自己，下一轮起生效。';

/**
 * 工具箱里的「回复要求」：只读展示作者写的，卡头一个开关（默认开）。
 * 玩家不能改作者的文本；作者没写（或设定还没读到）时整张卡不出现。
 * 与人设、补充设定共用 my-settings 查询（同一个缓存，不多发请求）。
 */
export function ChatReplyGuideModule({ characterId }: { characterId: string }) {
  const guide = useCharacterMySettingsQuery(characterId).data?.reply_guide;
  if (!guide) return null;
  return <ReplyGuideCard characterId={characterId} guide={guide} />;
}

function ReplyGuideCard({ characterId, guide }: { characterId: string; guide: Guide }) {
  const put = usePutCharacterMySettingsMutation(characterId);
  const [open, toggle] = useFoldState('reply_guide', false);
  const [failed, setFailed] = useState(false);
  const on = !guide.off;

  const flip = () => {
    setFailed(false);
    // 乐观更新与失败回滚在 mutation 里；这里只负责提示。
    put.mutate({ reply_guide_off: on }, { onError: () => setFailed(true) });
  };

  return (
    <ModuleCard
      tone="guide"
      icon={ScrollText}
      title="回复要求"
      help={HELP}
      summary={
        failed ? (
          <span className="text-destructive">没保存上，再点一次</span>
        ) : (
          <>作者设计 · {on ? <span className="text-guide">使用中</span> : '已关闭'}</>
        )
      }
      open={open}
      onToggle={toggle}
      action={<GuideSwitch checked={on} pending={put.isPending} onClick={flip} />}
    >
      <GuideText text={guide.author} dimmed={!on} />
    </ModuleCard>
  );
}

function GuideSwitch({
  checked,
  pending,
  onClick,
}: {
  checked: boolean;
  pending: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label="使用作者的回复要求"
      aria-checked={checked}
      aria-busy={pending}
      disabled={pending}
      onClick={onClick}
      className={cn(
        "relative h-[22px] w-[38px] shrink-0 rounded-full p-0.5 after:absolute after:-inset-x-1.5 after:-inset-y-2.5 after:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-guide/50 disabled:cursor-wait",
        checked ? 'bg-guide' : 'bg-muted-foreground/30'
      )}
    >
      <span
        className={cn(
          'block size-[18px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.22)] transition-transform duration-150 motion-reduce:transition-none',
          checked && 'translate-x-4'
        )}
      />
    </button>
  );
}

/** 原文默认收成 6 行，超出才给「展开」。 */
function GuideText({ text, dimmed }: { text: string; dimmed: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node && !expanded) setOverflows(node.scrollHeight > node.clientHeight + 1);
  }, [text, expanded]);
  return (
    <div className={cn('transition-opacity', dimmed && 'opacity-45')}>
      <p
        ref={ref}
        className={cn(
          'whitespace-pre-wrap break-words border-l-2 border-guide/40 pl-3 text-[13px] leading-6 text-foreground/90',
          !expanded && 'line-clamp-6'
        )}
      >
        {text}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          onClick={() => setExpanded((value) => !value)}
          className="mt-1 min-h-9 text-[12px] text-guide"
        >
          {expanded ? '收起' : '展开'}
        </button>
      ) : null}
    </div>
  );
}
