'use client';

import type { PublicDriveModes } from '@miniapp/shared';

import { cn } from '@/lib/utils';

/**
 * 线的两端：香槟金代表“你”，玫瑰粉代表“角色”。两色亮度、饱和度相同，只有色相不同，
 * 四档之间没有高低之分；每档取自己在线上位置的颜色。
 */
const YOU_HUE = 34;
const ROLE_HUE = 330;

function hueAt(index: number, count: number): number {
  const t = count <= 1 ? 0 : index / (count - 1);
  // 从 34° 经 0° 走到 330°（-64°），不绕到冷色。
  return (YOU_HUE - t * (YOU_HUE + 360 - ROLE_HUE) + 360) % 360;
}

function modeColor(index: number, count: number): string {
  return `hsl(${hueAt(index, count).toFixed(1)} 55% var(--drive-lightness))`;
}

function modeColorAlpha(index: number, count: number, alpha: number): string {
  return `hsl(${hueAt(index, count).toFixed(1)} 55% var(--drive-lightness) / ${alpha})`;
}

interface ChatDriveModePickerProps {
  driveModes: PublicDriveModes;
  activeId: string | undefined;
  pendingId: string | null;
  failed: boolean;
  onChange: (id: string) => void;
}

/** 「自定义」里的剧情模式：标题右边是两端图例，下面的线就是按钮，说明框只写说明。 */
export function ChatDriveModePicker({
  driveModes,
  activeId,
  pendingId,
  failed,
  onChange,
}: ChatDriveModePickerProps) {
  const modes = driveModes.modes;
  if (modes.length === 0) return null;
  const selectedId = pendingId ?? activeId ?? driveModes.default_mode_id;
  const selectedIndex = Math.max(
    0,
    modes.findIndex((mode) => mode.id === selectedId)
  );
  const selected = modes[selectedIndex];
  const count = modes.length;
  const youColor = modeColor(0, Math.max(count, 2));
  const roleColor = modeColor(Math.max(count, 2) - 1, Math.max(count, 2));
  const gradient = `linear-gradient(90deg, ${youColor}, ${roleColor})`;

  return (
    <section aria-label="剧情模式" className="py-3 first:pt-1">
      <div className="mb-2 flex min-h-[22px] items-center gap-2">
        <h3 className="text-[13px] font-semibold text-foreground">剧情模式</h3>
        <span className="flex-1" />
        <span className="flex items-center gap-1.5 text-[10.5px] font-medium" aria-hidden>
          <span style={{ color: youColor }}>你来带</span>
          <i
            className="block h-0.5 w-[22px] rounded-sm opacity-80"
            style={{ background: gradient }}
          />
          <span style={{ color: roleColor }}>角色来带</span>
        </span>
      </div>
      <div
        className="relative grid"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
        role="radiogroup"
        aria-label="剧情模式"
      >
        <div
          aria-hidden
          className="absolute top-[11px] h-[3px] rounded-[3px] opacity-80"
          style={{ left: `${50 / count}%`, right: `${50 / count}%`, background: gradient }}
        />
        {modes.map((mode, index) => (
          <DriveStop
            key={mode.id}
            label={mode.ui_label}
            index={index}
            count={count}
            active={index === selectedIndex}
            pending={mode.id === pendingId}
            disabled={pendingId !== null}
            onClick={() => onChange(mode.id)}
          />
        ))}
      </div>
      {selected?.description ? (
        <p
          className="mt-1 rounded-[10px] border-l-[3px] px-[11px] py-[7px] text-[12.5px] leading-[18px] text-foreground"
          style={{
            borderColor: modeColor(selectedIndex, count),
            backgroundColor: modeColorAlpha(selectedIndex, count, 0.09),
          }}
        >
          {selected.description}
        </p>
      ) : null}
      {failed ? (
        <p className="mt-1.5 text-[10px] text-destructive" role="alert">
          未保存，请重试
        </p>
      ) : null}
    </section>
  );
}

function DriveStop({
  label,
  index,
  count,
  active,
  pending,
  disabled,
  onClick,
}: {
  label: string;
  index: number;
  count: number;
  active: boolean;
  pending: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const color = modeColor(index, count);
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      aria-busy={pending}
      disabled={disabled}
      onClick={onClick}
      className="relative flex h-12 min-w-0 flex-col items-center gap-1.5 pt-[5px] focus-visible:outline-none disabled:cursor-wait [&:focus-visible>span]:ring-2 [&:focus-visible>span]:ring-primary/50"
    >
      <i
        aria-hidden
        className={cn(
          'block size-[15px] rounded-full border-2 bg-card transition-transform duration-200 motion-reduce:transition-none',
          active && 'scale-125'
        )}
        style={{
          borderColor: color,
          backgroundColor: active ? color : undefined,
          boxShadow: active ? `0 0 0 4px ${modeColorAlpha(index, count, 0.2)}` : undefined,
        }}
      />
      <span
        className={cn(
          'max-w-full truncate rounded-full px-[9px] py-0.5 text-xs',
          active ? 'font-semibold' : 'font-medium text-muted-foreground'
        )}
        style={active ? { color, backgroundColor: modeColorAlpha(index, count, 0.13) } : undefined}
      >
        {label}
      </span>
    </button>
  );
}
