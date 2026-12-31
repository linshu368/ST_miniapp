import type { EditorStatus } from '@/lib/advanced-card/editor-session';

export const SAVE_TEXT: Record<EditorStatus, string> = {
  idle: '保存草稿',
  dirty: '保存草稿',
  saving: '保存中…',
  saved: '已保存',
  error: '重试保存',
  conflict: '保存草稿',
};
