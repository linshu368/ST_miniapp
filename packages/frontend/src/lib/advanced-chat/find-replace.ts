/** 编辑消息时的查找与替换。普通文字照字面找、照字面换；正则由调用方放到带时限的 Worker 里跑。 */
export const countText = (text: string, find: string): number =>
  find ? text.split(find).length - 1 : 0;

export const replaceText = (
  text: string,
  find: string,
  replacement: string,
  all: boolean
): string =>
  // 用函数给替换文字，里面的 $& 之类才会原样写进去
  all ? text.split(find).join(replacement) : text.replace(find, () => replacement);

export function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}
