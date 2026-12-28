export const ADVANCED_IMPORT_PATH = '/creation/advanced/import';
export const advancedEditorPath = (id: string) => `/creation/advanced/${encodeURIComponent(id)}`;
/** new=1：服务端还没有这张卡，先给空白的编辑页。simple 记着是从哪份简洁草稿切过来的。 */
export function newAdvancedPath(id: string, simpleDraftId?: string): string {
  const params = new URLSearchParams({ new: '1' });
  if (simpleDraftId) params.set('simple', simpleDraftId);
  return `${advancedEditorPath(id)}?${params}`;
}
