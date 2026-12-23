/** 只求意境，按中文版大致篇幅分档；数字是这一档包含的最大字数。 */
const BOOKS: ReadonlyArray<readonly [maxChars: number, label: string]> = [
  [4_000, '一篇《孔乙己》'],
  [15_000, '一篇《故乡》'],
  [45_000, '一部《倾城之恋》'],
  [90_000, '一部《边城》'],
  [180_000, '一部《活着》'],
  [380_000, '一部《百年孤独》'],
  [750_000, '一部《白鹿原》'],
  [1_600_000, '一部《红楼梦》'],
  [5_000_000, '一部《追忆似水年华》'],
];

/** 用户只看到书名，看不到字数。 */
export function yearReviewBook(totalChars: number): string {
  return BOOKS.find(([max]) => totalChars <= max)?.[1] ?? '一整套《金庸作品集》';
}
