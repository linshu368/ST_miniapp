/**
 * 从作者选的文件里取出角色卡 JSON（和可作封面的图片）。只读取，不识别来源、不转换——
 * 换算规则在服务端，只有一份。
 */
export interface CardFile {
  raw: Record<string, unknown>;
  /** PNG 卡本身，或 CHARX 里的主图；可以直接当封面 */
  cover: File | null;
}

export const MAX_CARD_FILE_BYTES = 50 * 1024 * 1024;
/** 服务端请求体上限 8MB，留一点余量给外层字段 */
const MAX_JSON_BYTES = 8 * 1024 * 1024 - 1024;
/** 带上通用类型：部分安卓文件选择器不认识 .charx，只列扩展名会选不中 */
export const CARD_FILE_ACCEPT =
  '.json,.png,.charx,application/json,image/png,application/zip,application/octet-stream';

const fail = (message: string): never => {
  throw new Error(message);
};

export async function readCardFile(file: File): Promise<CardFile> {
  if (file.size > MAX_CARD_FILE_BYTES) fail('文件超过 50MB');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const card = isPng(bytes)
    ? { raw: parseJson(pngCardText(bytes)), cover: file }
    : isZip(bytes)
      ? await readCharx(bytes)
      : { raw: parseJson(decodeText(bytes)), cover: null };
  if (new Blob([JSON.stringify(card.raw)]).size > MAX_JSON_BYTES)
    fail('内容超过 8MB，请精简后再试');
  return card;
}

function parseJson(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    return fail('文件内容不完整，请重新导出后再试');
  }
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : fail('这个文件不是角色卡');
}

function decodeText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('gb18030').decode(bytes);
  }
}

const isPng = (bytes: Uint8Array) =>
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((value, index) => bytes[index] === value);
const isZip = (bytes: Uint8Array) =>
  [0x50, 0x4b, 0x03, 0x04].every((value, index) => bytes[index] === value);
const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

/** 酒馆把卡写在 PNG 的 tEXt 块里：chara 是 V2，ccv3 是 V3，都有时以 V3 为准。内容是 base64。 */
function pngCardText(bytes: Uint8Array): string {
  const view = viewOf(bytes);
  const found = new Map<string, string>();
  for (let offset = 8; offset + 12 <= bytes.length; ) {
    const length = view.getUint32(offset);
    const type = latin1(bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'tEXt') {
      const split = data.indexOf(0);
      if (split > 0)
        found.set(latin1(data.subarray(0, split)).toLowerCase(), latin1(data.subarray(split + 1)));
    }
    if (type === 'IEND') break;
    offset += length + 12;
  }
  const encoded = found.get('ccv3') ?? found.get('chara');
  if (!encoded) return fail('这张图片里没有角色卡内容，请选原始的角色卡图片');
  try {
    return decodeText(Uint8Array.from(atob(encoded.trim()), (char) => char.charCodeAt(0)));
  } catch {
    return fail('图片里的角色卡内容不完整');
  }
}

/** CHARX 是 zip：卡在 card.json，主图在 assets 里。用浏览器自带的解压，不引入依赖。 */
async function readCharx(bytes: Uint8Array): Promise<CardFile> {
  const entries = zipEntries(bytes);
  const card = entries.get('card.json') ?? fail('这个文件里没有角色卡内容');
  const raw = parseJson(decodeText(await unzip(bytes, card)));
  const iconName = [...entries.keys()].find((name) =>
    /^assets\/icon\/.*main\.(png|jpe?g|webp)$/i.test(name)
  );
  const icon = iconName ? entries.get(iconName) : undefined;
  if (!icon || !iconName) return { raw, cover: null };
  const extension = iconName.split('.').pop()!.toLowerCase();
  const type = `image/${extension === 'jpg' ? 'jpeg' : extension}`;
  // 主图坏了只是少一张封面，不影响导入
  const cover = await unzip(bytes, icon).then(
    (data) => new File([data], iconName, { type }),
    () => null
  );
  return { raw, cover };
}

interface ZipEntry {
  method: number;
  compressed: number;
  size: number;
  offset: number;
}

function zipEntries(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = viewOf(bytes);
  const broken = '文件不完整，请改用 PNG 或 JSON';
  let end = bytes.length - 22;
  // 目录结尾标记在文件最后 64KB 注释范围内
  while (end >= Math.max(0, bytes.length - 65_557) && view.getUint32(end, true) !== 0x06054b50)
    end -= 1;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) return fail(broken);
  const count = view.getUint16(end + 10, true);
  let cursor = view.getUint32(end + 16, true);
  const entries = new Map<string, ZipEntry>();
  for (let index = 0; index < count; index += 1) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== 0x02014b50)
      return fail(broken);
    const nameLength = view.getUint16(cursor + 28, true);
    entries.set(new TextDecoder().decode(bytes.subarray(cursor + 46, cursor + 46 + nameLength)), {
      method: view.getUint16(cursor + 10, true),
      compressed: view.getUint32(cursor + 20, true),
      size: view.getUint32(cursor + 24, true),
      offset: view.getUint32(cursor + 42, true),
    });
    cursor +=
      46 + nameLength + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true);
  }
  return entries;
}

async function unzip(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array<ArrayBuffer>> {
  if (entry.size > MAX_CARD_FILE_BYTES || entry.offset + 30 > bytes.length)
    return fail('文件不完整，请改用 PNG 或 JSON');
  const view = viewOf(bytes);
  const start =
    entry.offset +
    30 +
    view.getUint16(entry.offset + 26, true) +
    view.getUint16(entry.offset + 28, true);
  const data = bytes.slice(start, start + entry.compressed);
  if (entry.method === 0) return data;
  if (entry.method !== 8 || typeof DecompressionStream === 'undefined')
    return fail('这台设备打不开 .charx，请改用 PNG 或 JSON');
  const reader = new Blob([data])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'))
    .getReader();
  const output = new Uint8Array(entry.size);
  let written = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return output.slice(0, written);
    // 实际解出来比声明的大：压缩炸弹或文件损坏
    if (written + value.length > entry.size) {
      await reader.cancel();
      return fail('文件不完整，请改用 PNG 或 JSON');
    }
    output.set(value, written);
    written += value.length;
  }
}
