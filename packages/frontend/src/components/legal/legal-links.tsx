import Link from 'next/link';

/** 「我的」页最底下的协议入口。 */
export function LegalLinks() {
  return (
    <p className="mt-8 text-center text-xs text-muted-foreground">
      <Link href="/legal/terms" className="px-1 py-2">
        用户协议
      </Link>
      <span aria-hidden> · </span>
      <Link href="/legal/privacy" className="px-1 py-2">
        隐私政策
      </Link>
    </p>
  );
}
