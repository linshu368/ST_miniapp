import {
  BookOpen,
  CodeXml,
  IdCard,
  Paintbrush,
  PenLine,
  Settings2,
  type LucideIcon,
} from 'lucide-react';
import type { LookTab } from './section-look';
import type { PromptTab } from './section-prompt';

export type EditorTab = '基础信息' | '主提示词' | '引导页 HTML' | '世界书' | '平台美化' | '设置';

export const EDITOR_TABS: ReadonlyArray<{ name: EditorTab; icon: LucideIcon }> = [
  { name: '基础信息', icon: IdCard },
  { name: '主提示词', icon: PenLine },
  { name: '引导页 HTML', icon: CodeXml },
  { name: '世界书', icon: BookOpen },
  { name: '平台美化', icon: Paintbrush },
  { name: '设置', icon: Settings2 },
];

export interface Place {
  tab: EditorTab;
  prompt: PromptTab;
  look: LookTab;
}

export type TabCounts = Partial<Record<EditorTab, number>>;
