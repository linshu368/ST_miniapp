import type { AdvancedChatView } from '@miniapp/shared';

/**
 * 消息气泡和春水手机版一致（颜色、圆角、阴影都是量出来的），作者的 CSS 是照着它写的。
 * 底色和边框跟着玩家调的「气泡不透明度」走；作者的样式优先级更高，可以整个改掉。
 * 字色单独记成变量，stage-ink 靠它认出作者有没有自己写字色。
 */
const AI_DAY_CLASS =
  'rounded-[14px] border p-[18px] border-[rgb(224_216_204/calc(0.3*var(--advanced-bubble,1)))] bg-[rgb(255_255_255/var(--advanced-bubble,1))] [--bubble-ink:rgb(50_36_27)] text-[color:var(--bubble-ink)] shadow-[0_1px_3px_rgb(50_36_27/calc(0.05*var(--advanced-bubble,1))),0_8px_24px_-14px_rgb(50_36_27/calc(0.15*var(--advanced-bubble,1)))]';
const AI_BUBBLE_CLASS = `${AI_DAY_CLASS} dark:border-[rgb(88_77_65/calc(0.3*var(--advanced-bubble,1)))] dark:bg-[rgb(46_43_41/var(--advanced-bubble,1))] dark:[--bubble-ink:rgb(235_230_224)] dark:shadow-[inset_0_1px_0_rgb(240_231_219/calc(0.04*var(--advanced-bubble,1))),0_8px_24px_-14px_rgb(0_0_0/calc(0.5*var(--advanced-bubble,1)))]`;
/** 夜间也按白天画：连同里面的主题色一起换，见 globals.css */
const AI_DAY_BUBBLE_CLASS = `advanced-day-bubble ${AI_DAY_CLASS}`;

export const USER_BUBBLE_CLASS =
  'ml-auto w-fit max-w-[90%] rounded-[18px_18px_7.25px_18px] border p-[13.5px] border-[rgb(217_163_157/calc(0.45*var(--advanced-bubble,1)))] bg-[rgb(251_234_230/var(--advanced-bubble,1))] [--bubble-ink:rgb(74_45_45)] text-[color:var(--bubble-ink)] dark:border-[rgb(172_83_83/calc(0.6*var(--advanced-bubble,1)))] dark:bg-[rgb(70_42_42/var(--advanced-bubble,1))] dark:[--bubble-ink:rgb(245_234_229)]';

export interface ReplyLook {
  /** 按风月的习惯排版：留着 `<font color>` */
  fengyue: boolean;
  /** 回复气泡固定用浅色 */
  day: boolean;
}
/** 风月的样式多半只写了深色的字和半透明的浅色面板，放进深色气泡会发灰、看不清；写了深色样式的才跟着昼夜走。 */
export const replyLook = (origin: AdvancedChatView['origin'], css: string): ReplyLook => {
  const fengyue = origin === 'fengyue';
  return { fengyue, day: fengyue && !/\.dark\b/.test(css) };
};
export const aiBubbleClass = ({ day }: ReplyLook): string =>
  day ? AI_DAY_BUBBLE_CLASS : AI_BUBBLE_CLASS;
