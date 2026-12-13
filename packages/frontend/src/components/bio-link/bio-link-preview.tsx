'use client';

/** 预览里把链接标蓝：提醒「文字可以改，链接别动」 */
export function BioTextPreview({ text, link }: { text: string; link: string }) {
  const at = link ? text.indexOf(link) : -1;
  return (
    <p className="select-text break-all rounded-[14px] border border-border bg-background px-3.5 py-2.5 text-[13px] leading-[1.6] text-foreground/90">
      {at < 0 ? (
        text
      ) : (
        <>
          {text.slice(0, at)}
          <span className="text-[#5b8def] dark:text-[#8ab4ff]">{link}</span>
          {text.slice(at + link.length)}
        </>
      )}
    </p>
  );
}
