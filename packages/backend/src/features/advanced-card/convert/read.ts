/** 从不可信的导入 JSON 里取值：类型不对一律当作没有，不抛错；文字原样返回，不裁剪、不改写。 */
export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
export const objectOf = (value: unknown): Json => (isObject(value) ? value : {});
export const listOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
export const textsOf = (value: unknown): string[] =>
  listOf(value).filter((item): item is string => typeof item === 'string');
export function numberOf(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
export function intIn(value: unknown, min: number, max: number, fallback: number): number {
  return Math.min(max, Math.max(min, Math.trunc(numberOf(value, fallback))));
}
export function intsIn(value: unknown, min: number, max: number): number[] {
  const valid = listOf(value).filter(
    (item): item is number => Number.isInteger(item) && Number(item) >= min && Number(item) <= max
  );
  return [...new Set(valid)];
}
/** 有没有实际内容：空串、空数组、空对象、全是空值的对象都算没有。 */
export function hasContent(value: unknown): boolean {
  if (typeof value === 'string') return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  return isObject(value) && Object.values(value).some(hasContent);
}

/**
 * Postgres 的 jsonb 存不了 NUL 和落单的代理字符，整份会写入失败；只去掉这两种不可见的坏字符，其余原样。
 * 键名也要处理。深度设上限，防止恶意嵌套拖垮递归。
 */
const storableText = (value: string) =>
  value.replaceAll('\u0000', '').replace(/\p{Surrogate}/gu, '\uFFFD');
export function storableJson(value: unknown, depth = 0): unknown {
  if (depth > 200) return null;
  if (typeof value === 'string') return storableText(value);
  if (Array.isArray(value)) return value.map((item) => storableJson(item, depth + 1));
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [storableText(key), storableJson(item, depth + 1)])
  );
}
