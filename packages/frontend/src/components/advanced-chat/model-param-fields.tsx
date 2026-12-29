'use client';

import type { AdvancedModelParams } from '@miniapp/shared';

/** fallback 只是没调过时滑杆停的位置，不会传给模型 */
export const MODEL_PARAM_FIELDS: ReadonlyArray<{
  key: keyof AdvancedModelParams;
  /** 玩家在聊天设置里看到的名字 */
  label: string;
  /** 作者在编辑器里看到的名字 */
  authorLabel: string;
  min: number;
  max: number;
  fallback: number;
}> = [
  { key: 'temperature', label: '温度', authorLabel: 'Temperature', min: 0, max: 2, fallback: 0.7 },
  { key: 'top_p', label: 'Top_P', authorLabel: 'Top P', min: 0, max: 1, fallback: 0.8 },
  {
    key: 'presence_penalty',
    label: '存在惩罚',
    authorLabel: 'Presence Penalty',
    min: -2,
    max: 2,
    fallback: 0,
  },
  {
    key: 'frequency_penalty',
    label: '频率惩罚',
    authorLabel: 'Frequency Penalty',
    min: -2,
    max: 2,
    fallback: 0,
  },
];
export const MODEL_PARAM_STEP = 0.05;

/** 滑杆右侧：调过就显示数值和「恢复默认」，没调过显示会用什么 */
export function ModelParamValue({
  label,
  value,
  inheritedText,
  onReset,
}: {
  label: string;
  /** null = 没调过 */
  value: number | null;
  inheritedText: string;
  onReset: () => void;
}) {
  if (value === null)
    return <span className="text-[12.5px] text-muted-foreground">{inheritedText}</span>;
  return (
    <>
      <button
        type="button"
        aria-label={`${label}恢复默认`}
        onClick={onReset}
        className="-my-2 min-h-9 px-1 text-[12px] text-muted-foreground"
      >
        恢复默认
      </button>
      <b>{value.toFixed(2)}</b>
    </>
  );
}
