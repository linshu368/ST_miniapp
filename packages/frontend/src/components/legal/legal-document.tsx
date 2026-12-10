'use client';

import { Fragment, useCallback, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useTelegramBackButton } from '@/lib/telegram';

/** 只认原文用到的几种写法：**加粗**。 */
function inline(text: string): ReactNode {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith('**') && part.endsWith('**') ? (
      <strong key={index} className="font-semibold text-foreground">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <Fragment key={index}>{part}</Fragment>
    )
  );
}

type Block =
  | { kind: 'h2'; text: string }
  | { kind: 'p'; text: string }
  | { kind: 'ul'; items: string[] }
  | { kind: 'ol'; items: string[] };

function parse(markdown: string): { title: string; blocks: Block[] } {
  let title = '';
  const blocks: Block[] = [];
  for (const raw of markdown.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const ordered = /^\d+\.\s+(.*)$/.exec(line);
    const listKind = line.startsWith('- ') ? 'ul' : ordered ? 'ol' : null;
    if (line.startsWith('# ')) title = line.slice(2);
    else if (line.startsWith('## ')) blocks.push({ kind: 'h2', text: line.slice(3) });
    else if (listKind) {
      const item = listKind === 'ul' ? line.slice(2) : ordered![1]!;
      const last = blocks.at(-1);
      if (last && last.kind === listKind) last.items.push(item);
      else blocks.push({ kind: listKind, items: [item] });
    } else blocks.push({ kind: 'p', text: line });
  }
  return { title, blocks };
}

export function LegalDocument({ markdown }: { markdown: string }) {
  const router = useRouter();
  const { title, blocks } = parse(markdown);
  // 从年龄确认卡或「我的」点进来都有上一页；直接打开链接时回发现页。
  const goBack = useCallback(() => {
    if (window.history.length > 1) router.back();
    else router.replace('/characters');
  }, [router]);
  useTelegramBackButton(goBack);

  return (
    <main className="mx-auto min-h-dvh w-full max-w-lg bg-background pb-[calc(env(safe-area-inset-bottom)+2.5rem)]">
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-border bg-background/80 px-3 py-3 pt-[calc(env(safe-area-inset-top)+0.75rem)] backdrop-blur-xl">
        <Button
          variant="ghost"
          size="icon"
          onClick={goBack}
          className="rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
          aria-label="返回"
        >
          <ChevronLeft className="h-5 w-5" aria-hidden />
        </Button>
        <h1 className="text-base font-bold tracking-wide">{title}</h1>
      </header>
      <article className="px-5 pt-2 text-sm leading-7 text-foreground/85">
        {blocks.map((block, index) => {
          if (block.kind === 'h2')
            return (
              <h2 key={index} className="mb-1 mt-6 text-[15px] font-bold text-foreground">
                {block.text}
              </h2>
            );
          if (block.kind === 'p')
            return (
              <p key={index} className="my-2">
                {inline(block.text)}
              </p>
            );
          const List = block.kind;
          return (
            <List
              key={index}
              className={`my-2 space-y-1 pl-5 ${block.kind === 'ul' ? 'list-disc' : 'list-decimal'} marker:text-muted-foreground`}
            >
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>{inline(item)}</li>
              ))}
            </List>
          );
        })}
      </article>
    </main>
  );
}
