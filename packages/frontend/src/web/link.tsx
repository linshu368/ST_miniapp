import { forwardRef, type AnchorHTMLAttributes } from 'react';
import { useRouter } from './navigation';
import { prefetchWebRoute } from './routes';

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
  prefetch?: boolean;
  replace?: boolean;
  scroll?: boolean;
};

function triggerPrefetch(href: string, prefetch: boolean | undefined): void {
  if (prefetch === false || typeof window === 'undefined') return;
  try {
    const url = new URL(href, window.location.href);
    if (url.origin !== window.location.origin) return;
    prefetchWebRoute(url.pathname);
  } catch {
    // 非法 URL 不预取。
  }
}

const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(
  { href, prefetch, replace, scroll, onClick, onPointerEnter, onTouchStart, ...props },
  ref
) {
  const router = useRouter();
  return (
    <a
      {...props}
      ref={ref}
      href={href}
      onPointerEnter={(event) => {
        onPointerEnter?.(event);
        triggerPrefetch(href, prefetch);
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        triggerPrefetch(href, prefetch);
      }}
      onClick={(event) => {
        onClick?.(event);
        if (
          event.defaultPrevented ||
          event.button !== 0 ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey ||
          props.download ||
          props.target
        )
          return;
        const url = new URL(href, window.location.href);
        if (url.origin !== window.location.origin) return;
        event.preventDefault();
        router[replace ? 'replace' : 'push'](href, { scroll });
      }}
    />
  );
});
export default Link;
