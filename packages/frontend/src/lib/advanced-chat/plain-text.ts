/** 去掉标签和样式，剩下玩家读得到的字；末尾写到一半的标签也算标签 */
export const plainText = (source: string): string =>
  source
    .replace(/<(style|script)\b[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/<[a-z/!][^>]*(?:>|$)/gi, '');

/** 作者的面板常是先写外壳再写字，只有外壳时画出来是个空气泡 */
export const hasVisibleContent = (source: string): boolean =>
  /<(?:img|svg|video|audio|iframe|hr)\b/i.test(source) || plainText(source).trim() !== '';
