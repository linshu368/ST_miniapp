/** 支付方式按钮右上角的「推荐」角标；父按钮需要 relative。 */
export function RecommendBadge() {
  return (
    <span className="pointer-events-none absolute -right-1.5 -top-2 rounded-full bg-primary px-1.5 text-[9px] font-semibold leading-4 text-primary-foreground dark:bg-[#d7bd96] dark:text-[#292119]">
      推荐
    </span>
  );
}
