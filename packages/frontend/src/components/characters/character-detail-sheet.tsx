'use client';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronLeft, ChevronRight, Loader2, Sparkles, X } from 'lucide-react';
import type { CharacterSummary } from '@miniapp/shared';
import { useCharacterQuery } from '@/lib/api/characters';
import { useSubmitCharacterReportMutation } from '@/lib/api/character-report';
import { requireAccount } from '@/lib/auth/login-sheet';
import { chatEntryPath } from '@/lib/chat-entry';
import { rememberPublicCreatorOpener } from '@/lib/roleplay-navigation';
import { useCharacterSocialQuery } from '@/lib/api/character-social';
import { characterRoomGradient } from '@/lib/utils/character-hue';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { lobbyImageUrl } from './character-card';
import { useTelegramBackButton } from '@/lib/telegram/hooks';
import { CharacterSocialBar } from './character-social-bar';
import { CharacterComments } from './character-comments';
import { CharacterCoverViewer } from './character-cover-viewer';
import { CharacterDetailTabRow } from './character-detail-tab-row';
import { CharacterReportDialog } from './character-report-dialog';
import { useChatEntry } from './character-chat-entry';
import { CharacterDetailIntro } from './character-detail-intro';

export type CharacterDetailTab = 'intro' | 'comments';
interface CharacterDetailSheetProps {
  characterId: string | null;
  summary?: CharacterSummary;
  initialTab?: CharacterDetailTab;
  inConversation?: boolean;
  onClose: () => void;
  onEnter: (characterId: string, sessionId?: string) => void;
  entering?: boolean;
}

export function CharacterDetailSheet(props: CharacterDetailSheetProps) {
  const lastTarget = useRef<{ id: string; summary?: CharacterSummary } | null>(null);
  if (props.characterId) lastTarget.current = { id: props.characterId, summary: props.summary };
  const target = lastTarget.current;
  // 原卡 ⇄ 续章在同一个抽屉里往下翻：返回先回上一张，再关抽屉。
  const [stack, setStack] = useState<string[]>([]);
  useEffect(() => setStack([]), [props.characterId]);
  const router = useRouter();
  const viewId = stack.at(-1) ?? target?.id;
  const nested = stack.length > 0;
  return (
    <Sheet
      open={Boolean(props.characterId)}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      {target && viewId ? (
        <CharacterDetailContent
          key={viewId}
          {...props}
          characterId={viewId}
          summary={nested ? undefined : target.summary}
          open={Boolean(props.characterId)}
          inConversation={nested ? false : props.inConversation}
          onEnter={(id, sessionId) => {
            // 对话页里翻到别的卡再进入：对话页的 onEnter 只会关抽屉，这里直接跳过去。
            if (nested && props.inConversation) {
              props.onClose();
              router.push(chatEntryPath(id, { sessionId }));
            } else props.onEnter(id, sessionId);
          }}
          onOpenCharacter={(id) => setStack((current) => [...current, id])}
          onBack={nested ? () => setStack((current) => current.slice(0, -1)) : undefined}
        />
      ) : null}
    </Sheet>
  );
}

function CharacterDetailContent({
  characterId,
  summary,
  open,
  initialTab = 'intro',
  inConversation = false,
  onClose,
  onEnter,
  entering = false,
  onOpenCharacter,
  onBack,
}: Omit<CharacterDetailSheetProps, 'characterId'> & {
  characterId: string;
  open: boolean;
  onOpenCharacter: (id: string) => void;
  onBack?: () => void;
}) {
  const detailQuery = useCharacterQuery(characterId, { enabled: open });
  const character = detailQuery.data?.character ?? summary;
  const authorName = detailQuery.data?.character.author_name?.trim();
  const publicCreatorId = detailQuery.data?.character.public_creator_id;
  const authorHref = publicCreatorId ? `/creators/${encodeURIComponent(publicCreatorId)}` : null;
  const pathname = usePathname();
  const social = useCharacterSocialQuery(characterId, open);
  const chat = useChatEntry({
    characterId,
    open,
    readyId: character?.id,
    inConversation,
    entering,
    onClose,
    onEnter,
  });
  const { lastSession, label, disabled: chatDisabled } = chat;
  // 续章对接手者就是一张卡，只是按钮叫「接着玩」；接手要先注册（游客只能看）。
  const isContinuation = character?.kind === 'continuation';
  const chatLabel = isContinuation && !inConversation && label === '开始对话' ? '接着玩' : label;
  const enter = () => {
    if (isContinuation && !inConversation && !requireAccount('feature')) return;
    chat.enter();
  };
  const [tab, setTab] = useState<CharacterDetailTab>(initialTab);
  const [viewingCover, setViewingCover] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [failedCover, setFailedCover] = useState<string>();
  const isOwner = detailQuery.data?.character.is_owner === true;
  const reportMutation = useSubmitCharacterReportMutation(characterId);
  const coverUrl =
    character?.avatar_url && character.avatar_url !== failedCover
      ? character.avatar_url
      : undefined;
  useTelegramBackButton(
    open
      ? () => {
          if (reporting) setReporting(false);
          else if (viewingCover && coverUrl) setViewingCover(false);
          else if (onBack) onBack();
          else onClose();
        }
      : null,
    'dialog'
  );
  const coverOpener = useRef<HTMLButtonElement | null>(null);
  const reportOpener = useRef<HTMLButtonElement>(null);
  const showCover = (button: HTMLButtonElement) => {
    coverOpener.current = button;
    setViewingCover(true);
  };
  const [viewport, setViewport] = useState<{ height: number; bottom: number } | null>(null);
  const [dragY, setDragY] = useState(0);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const introScroll = useRef<HTMLDivElement>(null);
  const tabsId = useId();
  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setDragY(0);
    } else {
      setViewingCover(false);
      setReporting(false);
    }
  }, [open, initialTab]);
  useEffect(() => {
    if (!open) return;
    const viewport = window.visualViewport;
    const update = () =>
      setViewport({
        height: Math.max(180, (viewport?.height ?? window.innerHeight) - 12),
        bottom: Math.max(
          0,
          window.innerHeight - (viewport?.height ?? window.innerHeight) - (viewport?.offsetTop ?? 0)
        ),
      });
    update();
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    return () => {
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [open]);
  const selectTab = (next: CharacterDetailTab) => {
    setTab(next);
    // 选项切换只改同一层的内容；不改变底下列表或聊天的位置。
    closeButton.current?.focus({ preventScroll: true });
  };

  return (
    <SheetContent
      side="bottom"
      className="mx-auto flex h-[86dvh] max-w-lg flex-col overflow-hidden rounded-t-[26px] border-border bg-popover p-0 shadow-[0_-12px_48px_rgba(0,0,0,0.32)] motion-reduce:animate-none"
      overlayClassName="bg-black/55 backdrop-blur-[2px]"
      style={{
        maxHeight: viewport?.height,
        bottom: viewport?.bottom,
        translate: dragY ? `0 ${dragY}px` : undefined,
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        closeButton.current?.focus();
      }}
    >
      <div
        className="shrink-0 touch-none select-none"
        aria-label="下拉关闭角色详情"
        onTouchStart={(event) => {
          if (
            event.touches.length !== 1 ||
            (event.target instanceof Element && event.target.closest('button, a'))
          ) {
            touch.current = null;
            return;
          }
          touch.current = { x: event.touches[0]!.clientX, y: event.touches[0]!.clientY };
        }}
        onTouchMove={(event) => {
          if (!touch.current || event.touches.length !== 1) {
            touch.current = null;
            setDragY(0);
            return;
          }
          const dy = event.touches[0]!.clientY - touch.current.y;
          const dx = event.touches[0]!.clientX - touch.current.x;
          if (dy > 8 && dy > Math.abs(dx) * 1.4) setDragY(Math.min(130, dy * 0.65));
        }}
        onTouchEnd={() => {
          if (dragY > 52) onClose();
          touch.current = null;
          setDragY(0);
        }}
        onTouchCancel={() => {
          touch.current = null;
          setDragY(0);
        }}
      >
        <div
          className="mx-auto mb-2 mt-2.5 h-1 w-9 rounded-full bg-muted-foreground/25"
          aria-hidden
        />
        <header className="flex min-h-14 items-center gap-3 px-4 pb-2">
          {onBack ? (
            <button
              type="button"
              onClick={onBack}
              aria-label="返回上一张"
              className="-ml-2 -mr-2 flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-secondary"
            >
              <ChevronLeft className="size-5" />
            </button>
          ) : null}
          <div
            className="size-11 shrink-0 overflow-hidden rounded-xl border border-border"
            style={{ background: characterRoomGradient(characterId) }}
          >
            {coverUrl ? (
              <button
                type="button"
                className="block size-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                aria-label="查看角色头像大图"
                onClick={(event) => showCover(event.currentTarget)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={lobbyImageUrl(coverUrl)}
                  alt=""
                  className="size-full object-cover object-top"
                />
              </button>
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <SheetTitle className="flex items-center gap-1.5 text-[17px] font-semibold tracking-tight">
              <span className="truncate">{character?.name ?? '角色详情'}</span>
              {isContinuation ? (
                <span className="shrink-0 rounded-md bg-primary/15 px-1.5 py-0.5 text-[10px] font-semibold text-primary">
                  续章
                </span>
              ) : null}
            </SheetTitle>
            <SheetDescription
              className={
                authorName
                  ? 'mt-0.5 text-[13px] leading-5 text-muted-foreground'
                  : 'mt-0.5 text-[10px] text-muted-foreground/65'
              }
            >
              {authorName ? (
                authorHref && pathname !== authorHref ? (
                  <Link
                    href={authorHref}
                    prefetch={false}
                    onClick={() => publicCreatorId && rememberPublicCreatorOpener(publicCreatorId)}
                    className="relative inline-flex max-w-full items-center gap-0.5 rounded-sm text-primary/90 after:absolute after:inset-x-0 after:-inset-y-3 active:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title={`作者：${authorName}`}
                  >
                    <span className="truncate">作者：{authorName}</span>
                    <ChevronRight className="size-3.5 shrink-0" aria-hidden />
                  </Link>
                ) : (
                  <span className="block truncate" title={`作者：${authorName}`}>
                    作者：{authorName}
                  </span>
                )
              ) : tab === 'comments' ? (
                '评论'
              ) : (
                '角色介绍'
              )}
            </SheetDescription>
          </div>
          {tab === 'comments' && !inConversation ? (
            <button
              type="button"
              onClick={enter}
              disabled={chatDisabled}
              className="min-h-11 shrink-0 px-1.5 text-xs font-medium text-primary disabled:opacity-45"
            >
              {lastSession ? '继续聊' : '去聊天'}
            </button>
          ) : null}
          <button
            ref={closeButton}
            type="button"
            onClick={onClose}
            aria-label="关闭角色详情"
            className="-mr-1 flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground active:bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <X className="size-5" strokeWidth={1.6} />
          </button>
        </header>
      </div>
      <div className="shrink-0 px-4">
        <CharacterSocialBar
          characterId={characterId}
          name={character?.name ?? '角色'}
          onComments={() => selectTab('comments')}
        />
        {social.isError ? (
          <button
            type="button"
            onClick={() => void social.refetch()}
            className="min-h-11 w-full text-xs text-muted-foreground"
          >
            互动信息暂不可用，点击重试
          </button>
        ) : null}
      </div>
      <CharacterDetailTabRow
        tabsId={tabsId}
        tab={tab}
        commentCount={social.data?.comment_count}
        showReport={!isOwner}
        reportButtonRef={reportOpener}
        onSelectTab={setTab}
        onOpenReport={() => {
          if (!requireAccount('report')) return;
          setReporting(true);
        }}
      />
      <div
        role="tabpanel"
        id={`${tabsId}-intro-panel`}
        aria-labelledby={`${tabsId}-intro`}
        hidden={tab !== 'intro'}
        className={cn('min-h-0 flex-1 flex-col', tab === 'intro' && 'flex')}
      >
        <div
          ref={introScroll}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-5 pt-4"
        >
          <CharacterDetailIntro
            character={character}
            detail={detailQuery.data?.character}
            coverUrl={coverUrl}
            onShowCover={showCover}
            onCoverError={setFailedCover}
            failed={detailQuery.isError}
            onRetry={() => void detailQuery.refetch()}
            open={open}
            onOpenCharacter={onOpenCharacter}
          />
        </div>
        <footer className="shrink-0 border-t border-border/60 bg-popover px-5 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] pt-3">
          {!inConversation && chat.failed ? (
            <p role="alert" className="mb-2 text-xs text-rose dark:text-[#d9a3ad]">
              对话记录未加载，重试后再继续。
            </p>
          ) : null}
          <div className="flex gap-3">
            {!inConversation && lastSession ? (
              <button
                type="button"
                onClick={() => {
                  if (character) onEnter(character.id);
                }}
                disabled={entering}
                className="h-12 shrink-0 rounded-2xl border border-border px-5 text-[13px] text-muted-foreground disabled:opacity-45"
              >
                新对话
              </button>
            ) : null}
            <button
              type="button"
              disabled={chatDisabled}
              onClick={enter}
              className="flex h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-primary to-rose px-4 text-[14px] font-semibold text-primary-foreground transition-opacity active:opacity-85 disabled:opacity-55"
            >
              {entering ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}{' '}
              {chatLabel}
            </button>
          </div>
        </footer>
      </div>
      <div
        role="tabpanel"
        id={`${tabsId}-comments-panel`}
        aria-labelledby={`${tabsId}-comments`}
        hidden={tab !== 'comments'}
        className={cn('min-h-0 flex-1 flex-col', tab === 'comments' && 'flex')}
      >
        <CharacterComments characterId={characterId} active={open && tab === 'comments'} />
      </div>
      {open && viewingCover && coverUrl && (
        <CharacterCoverViewer
          src={coverUrl}
          name={character?.name ?? '角色'}
          onClose={() => setViewingCover(false)}
          returnFocus={() => coverOpener.current?.focus({ preventScroll: true })}
        />
      )}
      {open && reporting && !isOwner && (
        <CharacterReportDialog
          characterName={character?.name ?? '该角色'}
          authorName={authorName}
          onSubmitReport={(input) => reportMutation.mutateAsync(input)}
          onClose={() => setReporting(false)}
          returnFocus={() => reportOpener.current?.focus({ preventScroll: true })}
        />
      )}
    </SheetContent>
  );
}
