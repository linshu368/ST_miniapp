/** 试聊相关路径单独放：「我的创作」列表也要用，不能为几个字符串把整套聊天页代码拉进去。 */
export const CREATOR_LIST_PATH = '/creation?tab=created';
export const creatorEditorPath = (characterId: string) =>
  `/creation/characters/${encodeURIComponent(characterId)}/edit`;
export const creatorTestPath = (characterId: string) =>
  `/chat/${encodeURIComponent(characterId)}/test`;
