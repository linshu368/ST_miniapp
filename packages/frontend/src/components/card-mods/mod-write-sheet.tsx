'use client';

import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, Loader2, X } from 'lucide-react';
import { cardModPublishProblem, type CardMod, type CardModContent } from '@miniapp/shared';
import { Toast, useToast } from '@/components/advanced-editor/editor-chrome';
import { ConflictDialog, LeaveDialog } from '@/components/advanced-editor/editor-panels';
import { TextField } from '@/components/advanced-editor/fields';
import { usePullDownToClose } from '@/components/chat/use-pull-down-close';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { useCardModQuery } from '@/lib/api/card-mods';
import { useTelegramBackButton } from '@/lib/telegram';
import { cn } from '@/lib/utils';
import { CharCount, excessText, modExcess } from './mod-chars';
import {
  MOD_EDITOR_TABS,
  ModExtraInfo,
  ModSection,
  modTabCounts,
  type ModEditorTab,
} from './mod-editor-sections';
import { PublishFields, usePublish, usePublishForm } from './mod-publish-fields';
import { ModPrompts } from './mod-prompts';
import type { ModChat } from './paths';
import { useCardModEditor } from './use-card-mod-editor';

export interface WriteTarget {
  id: string;
  /** 新建：服务端还没有这个 MOD */
  fresh?: boolean;
  /** 默认只给当前这张卡用 */
  onlyThisCard?: boolean;
  /** 新建时已经有的内容 */
  start?: Partial<CardModContent['prompt']>;
}
interface WriteProps {
  target: WriteTarget;
  chat: ModChat;
  /** 存好了；enabled = 在这段对话里开着 */
  onSaved: (enabled: boolean) => void;
  /** 没点保存就关掉；wrote = 写过东西，留成草稿了 */
  onClose: (wrote: boolean) => void;
}

/**
 * 在对话里写 MOD：不离开对话，一页写完，多数人只用填一个框再点保存（春水如此）。
 * 内容编辑、存取、发布都和编辑页共用，这里只是换了个摆法。
 */
export function ModWriteSheet(props: WriteProps) {
  const { target, onClose } = props;
  const query = useCardModQuery(target.id, !target.fresh);
  if (target.fresh) return <WriteForm {...props} mod={null} />;
  if (query.data) return <WriteForm {...props} mod={query.data.mod} />;
  return (
    <Shell title="编辑 MOD" onClose={() => onClose(false)}>
      {query.isError ? (
        <div className="py-11 text-center text-[13px] text-muted-foreground">
          没加载出来
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mx-auto block min-h-11 px-4 text-primary"
          >
            重试
          </button>
        </div>
      ) : (
        <div role="status" className="flex justify-center py-11 text-muted-foreground">
          <Loader2 className="size-5 animate-spin" aria-label="加载中" />
        </div>
      )}
    </Shell>
  );
}

function Shell({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  usePullDownToClose(scroller, onClose);
  useTelegramBackButton(onClose, 'dialog');
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        ref={setScroller}
        side="bottom"
        // 第一个能聚焦的是输入框，手机上会一打开就弹键盘
        onOpenAutoFocus={(event) => event.preventDefault()}
        className="chat-scroll-area flex h-[92dvh] flex-col overflow-y-auto rounded-t-3xl border-border bg-background px-4 pc:max-w-[56rem]"
      >
        <div className="sticky top-0 z-20 -mx-4 flex shrink-0 items-center bg-background pb-1 pl-4 pr-2 pt-3">
          <SheetTitle className="flex-1 text-[16px] font-bold">{title}</SheetTitle>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="grid size-11 place-items-center text-muted-foreground"
          >
            <X className="size-5" aria-hidden />
          </button>
        </div>
        <SheetDescription className="sr-only">写好以后在这段对话里就能用</SheetDescription>
        {children}
      </SheetContent>
    </Sheet>
  );
}

function WriteForm({ target, chat, mod, onSaved, onClose }: WriteProps & { mod: CardMod | null }) {
  const entry = { chat, onlyThisCard: target.onlyThisCard };
  const editor = useCardModEditor(target.id, mod, entry, target.start);
  const form = usePublishForm(editor, entry);
  const { publish, busy } = usePublish(editor, chat.sessionId);
  /** 没成的原因，和当时的内容；接着改了就不再提 */
  const [failed, setFailed] = useState({ reason: '', content: editor.content });
  const [leaving, setLeaving] = useState(false);
  const { content, session, status } = editor;
  const excess = modExcess(content);
  const wrote = () => session.dirty || (!mod && editor.item !== null);
  const close = () => {
    // 自动保存开着时关掉会自己存；关着才要问
    if (!editor.autoSave && session.dirty) setLeaving(true);
    else onClose(wrote());
  };
  const save = async () => {
    const fail = (reason: string) => setFailed({ reason, content: session.getState().content });
    const missing = cardModPublishProblem(content);
    if (missing) return fail(missing === '名称' ? '先写个名称' : '先写点内容');
    const choice = form.choice();
    if (!choice) return;
    fail('');
    const reason = await publish(choice);
    if (reason) fail(reason);
    else onSaved(choice.start !== null || !form.canStart);
  };
  const problem =
    (excess && excessText(excess)) ||
    (failed.content === content && failed.reason) ||
    (status === 'error' && editor.error) ||
    '';
  return (
    <Shell title={mod ? '编辑 MOD' : '新建 MOD'} onClose={close}>
      <div className="flex-1 pb-4">
        <ModPrompts editor={editor} compact />
        <div className="mt-3">
          <TextField
            label="名称"
            maxLength={100}
            value={content.info.title}
            onChange={(title) => editor.patchInfo({ title })}
          />
        </div>
        <div className="mt-4 border-t border-border">
          <MoreSettings editor={editor} />
          <Fold title="发布设置" note={form.summary}>
            <PublishFields form={form} />
          </Fold>
        </div>
      </div>
      <footer className="sticky bottom-0 z-20 -mx-4 shrink-0 border-t border-border bg-background px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-2">
        <p className="flex justify-between gap-3 pb-2 text-xs text-muted-foreground">
          <span role={problem ? 'alert' : undefined} className="text-destructive">
            {problem}
          </span>
          <CharCount content={content} />
        </p>
        <Button
          type="button"
          className="min-h-12 w-full rounded-xl"
          disabled={busy || excess > 0}
          onClick={() => void save()}
        >
          {busy ? '请稍等…' : form.action}
        </Button>
      </footer>
      {leaving ? (
        <LeaveDialog
          open
          onClose={() => setLeaving(false)}
          onDiscard={() => onClose(!mod && editor.item !== null)}
          onSave={() =>
            void editor.flush().then((done) => (done ? onClose(true) : setLeaving(false)))
          }
        />
      ) : null}
      <ConflictDialog what="这个 MOD" editor={editor} />
    </Shell>
  );
}

const MORE: ModEditorTab[] = ['世界书', '视觉设置', '文本规则', '模型参数'];

/** 多数人用不到的收在一起；有内容的写出条数，不点开也知道里面有东西。 */
function MoreSettings({ editor }: { editor: ReturnType<typeof useCardModEditor> }) {
  const [toast, notify] = useToast();
  const counts = modTabCounts(editor.content);
  const filled = MORE.filter((tab) => counts[tab]);
  return (
    <Fold title="更多设置" note={(filled.length ? filled : MORE).join('、')}>
      <div className="border-l border-border pl-3">
        {MORE.map((tab) => {
          const Icon = MOD_EDITOR_TABS.find(({ name }) => name === tab)!.icon;
          return (
            <Fold
              key={tab}
              title={tab}
              icon={<Icon className="size-4 text-muted-foreground" aria-hidden />}
              note={counts[tab] ? `${counts[tab]} 项` : ''}
            >
              <ModSection editor={editor} tab={tab} notify={notify} />
            </Fold>
          );
        })}
        <Fold title="描述、标签" note={editor.content.info.tags.join('、')}>
          <ModExtraInfo editor={editor} />
        </Fold>
      </div>
      <Toast text={toast} />
    </Fold>
  );
}

function Fold({
  title,
  icon,
  note,
  children,
}: {
  title: string;
  icon?: ReactNode;
  note?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const Arrow = open ? ChevronDown : ChevronRight;
  return (
    <section aria-label={title} className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((now) => !now)}
        className="flex min-h-[52px] w-full items-center gap-2 text-left"
      >
        {icon}
        <span className="shrink-0 text-[14px] font-semibold">{title}</span>
        <span className="min-w-0 flex-1 truncate text-right text-xs text-muted-foreground">
          {note}
        </span>
        <Arrow className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      <div className={cn('pb-4', !open && 'hidden')}>{open ? children : null}</div>
    </section>
  );
}
