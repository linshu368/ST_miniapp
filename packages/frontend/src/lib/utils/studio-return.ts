import { advancedImageSlot, type ImagePlazaAspectRatio } from '@miniapp/shared';

const COPY = {
  character: {
    back: '返回角色编辑',
    title: '为角色创作封面',
    use: '用作角色封面',
    saving: '正在保存封面…',
  },
  cover: { back: '返回编辑', title: '为作品创作封面', use: '用作封面图', saving: '正在保存…' },
  background_desktop: {
    back: '返回编辑',
    title: '为作品创作背景',
    use: '用作聊天背景',
    saving: '正在保存…',
  },
  background_mobile: {
    back: '返回编辑',
    title: '为作品创作背景',
    use: '用作移动端背景图',
    saving: '正在保存…',
  },
} as const;
const RATIO: Record<keyof typeof COPY, ImagePlazaAspectRatio> = {
  character: '2:3',
  cover: '2:3',
  background_desktop: '16:9',
  background_mobile: '9:16',
};

/** 从哪张卡的哪个图位过来的：决定生图页上的说法和默认画幅。 */
function studioTarget(creatorReturn: string): keyof typeof COPY {
  return (
    advancedImageSlot(new URLSearchParams(creatorReturn.split('?')[1]).get('slot')) ?? 'character'
  );
}

export const studioReturnCopy = (creatorReturn: string) => COPY[studioTarget(creatorReturn)];

export function studioDefaultRatio(
  creatorReturn: string | null,
  ratios: readonly ImagePlazaAspectRatio[],
  fallback: ImagePlazaAspectRatio | undefined = ratios[0]
): ImagePlazaAspectRatio {
  const target = creatorReturn ? studioTarget(creatorReturn) : 'character';
  // 角色封面沿用原来的默认画幅，只有指定了图位的才按图位选
  const wanted = target === 'character' ? fallback : RATIO[target];
  return wanted && ratios.includes(wanted) ? wanted : (ratios[0] ?? '1:1');
}
