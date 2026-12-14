/**
 * 桥接页 PC 扫码：把支付链接编成内联 SVG 二维码，零外部图片/脚本依赖。
 */

import QRCode from 'qrcode';

const QR_SIZE_PX = 220;

/** 生成可直接嵌入 HTML 的二维码 SVG（白底黑点）。失败返回 null。 */
export function renderPaymentQrSvg(text: string, size = QR_SIZE_PX): string | null {
  const value = text.trim();
  if (!value || value.length > 2_048) return null;
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: 'M' });
    const n = qr.modules.size;
    const cell = size / n;
    const parts: string[] = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="支付二维码">`,
      `<rect width="${size}" height="${size}" fill="#ffffff"/>`,
    ];
    for (let y = 0; y < n; y += 1) {
      for (let x = 0; x < n; x += 1) {
        if (!qr.modules.get(x, y)) continue;
        parts.push(
          `<rect x="${(x * cell).toFixed(3)}" y="${(y * cell).toFixed(3)}" width="${cell.toFixed(3)}" height="${cell.toFixed(3)}" fill="#000000"/>`
        );
      }
    }
    parts.push('</svg>');
    return parts.join('');
  } catch {
    return null;
  }
}
