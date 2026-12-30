import type { AdvancedEditorModel } from './use-advanced-editor';

export const SAVE_TEXT: Record<AdvancedEditorModel['status'], string> = {
  idle: '保存草稿',
  dirty: '保存草稿',
  saving: '保存中…',
  saved: '已保存',
  error: '重试保存',
  conflict: '保存草稿',
};
