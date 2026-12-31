export const ADVANCED_IMPORT_PATH = '/creation/advanced/import';
export const advancedEditorPath = (id: string) => `/creation/advanced/${encodeURIComponent(id)}`;
/** new=1：服务端还没有这张卡，先给空白的编辑页。simple 记着是从哪份简洁草稿切过来的。 */
export function newAdvancedPath(id: string, simpleDraftId?: string): string {
  const params = new URLSearchParams({ new: '1' });
  if (simpleDraftId) params.set('simple', simpleDraftId);
  return `${advancedEditorPath(id)}?${params}`;
}

// 这次打开期间新建、还没存到服务端的卡：直接打开空白编辑页，不用先等一次注定读不到的请求
const unsaved = new Set<string>();
export const markUnsavedCard = (id: string) => void unsaved.add(id);
export const forgetUnsavedCard = (id: string) => void unsaved.delete(id);
export const isUnsavedCard = (id: string) => unsaved.has(id);
