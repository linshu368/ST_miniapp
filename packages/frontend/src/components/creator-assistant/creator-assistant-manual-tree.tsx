'use client';

import { useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, FileText, LoaderCircle } from 'lucide-react';
import type { CreatorAssistantManualModule, CreatorAssistantManualTreeData } from '@miniapp/shared';
import { cn } from '@/lib/utils';

function ManualModuleItem({
  mod,
  isOpen,
  onToggle,
  onSelectDoc,
}: {
  mod: CreatorAssistantManualModule;
  isOpen: boolean;
  onToggle: () => void;
  onSelectDoc: (docPath: string, title?: string) => void;
}) {
  if (mod.children.length === 0) {
    return (
      <button
        type="button"
        onClick={() => onSelectDoc(mod.path, mod.title)}
        className="flex w-full items-center justify-between px-2 py-2 text-left text-[12.5px] font-medium text-foreground active:bg-secondary/60"
      >
        <span className="truncate">{mod.title}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    );
  }

  return (
    <div className="py-0.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between gap-2 px-2 py-2 text-left text-[12.5px] font-medium text-foreground"
      >
        <span className="truncate">{mod.title}</span>
        <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] font-normal text-muted-foreground">
          {mod.children.length + 1} 篇
          <ChevronDown className={cn('size-3.5 transition-transform', isOpen && 'rotate-180')} />
        </span>
      </button>
      {isOpen ? (
        <div className="space-y-0.5 pb-1.5 pl-3">
          <button
            type="button"
            onClick={() => onSelectDoc(mod.path, mod.title)}
            className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-foreground/90 active:bg-secondary"
          >
            <FileText className="size-3.5 shrink-0 text-primary" />
            <span className="truncate">总览：{mod.title}</span>
          </button>
          {mod.children.map((child) => (
            <button
              key={child.id}
              type="button"
              onClick={() => onSelectDoc(child.path, child.title)}
              className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground active:bg-secondary active:text-foreground"
            >
              <span className="shrink-0 opacity-60">└</span>
              <span className="truncate">{child.title}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function CreatorAssistantManualTree({
  tree,
  fallbackTitle = '角色卡创作手册',
  loading,
  error,
  onRetry,
  onSelectDoc,
}: {
  tree: CreatorAssistantManualTreeData | undefined;
  fallbackTitle?: string;
  loading: boolean;
  error: boolean;
  onRetry: () => void;
  onSelectDoc: (docPath: string, title?: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openModules, setOpenModules] = useState<Record<string, boolean>>({});

  const toggleModule = (id: string) => setOpenModules((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="mx-4 mt-2.5 shrink-0 overflow-hidden rounded-2xl border border-border bg-background">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
      >
        <div className="flex min-w-0 items-center gap-2">
          <BookOpen className="size-4 shrink-0 text-primary" aria-hidden />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-primary">
              {tree?.title || fallbackTitle}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {tree ? `${tree.modules.length} 大模块 · 完整图文与范例` : '完整图文指南与范例'}
            </div>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-[11px] font-medium text-primary">
          {expanded ? '收起' : '展开查看'}
          <ChevronDown
            className={cn('size-3.5 transition-transform', expanded && 'rotate-180')}
            aria-hidden
          />
        </span>
      </button>

      {expanded ? (
        <div className="max-h-[260px] overflow-y-auto border-t border-border px-2.5 py-2">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-5 text-xs text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" />
              正在加载手册目录…
            </div>
          ) : error || !tree ? (
            <div className="py-4 text-center text-xs text-muted-foreground">
              <p>手册目录暂时没加载出来</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-2 rounded-lg border border-border px-3 py-1 text-primary"
              >
                重试
              </button>
            </div>
          ) : (
            <div className="divide-y divide-border/60">
              <button
                type="button"
                onClick={() => onSelectDoc(tree.entry.path, tree.entry.title)}
                className="flex w-full items-center justify-between px-2 py-2 text-left text-[12.5px] font-medium text-foreground active:bg-secondary/60"
              >
                <span className="truncate">{tree.entry.title}</span>
                <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
              </button>

              {tree.modules.map((mod) => (
                <ManualModuleItem
                  key={mod.id}
                  mod={mod}
                  isOpen={Boolean(openModules[mod.id])}
                  onToggle={() => toggleModule(mod.id)}
                  onSelectDoc={onSelectDoc}
                />
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
