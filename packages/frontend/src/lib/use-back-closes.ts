import { useEffect, useRef } from 'react';

/**
 * 返回键先关弹层：打开时压一条同地址的历史记录，按返回就只关弹层、不离开页面；
 * 用别的方式关掉时把这条记录退掉，历史不留垃圾。
 */
export function useBackCloses(open: boolean, close: () => void, stateKey: string) {
  const pushed = useRef(false);
  useEffect(() => {
    if (!open) return;
    window.history.pushState({ [stateKey]: true }, '');
    pushed.current = true;
    const onPop = () => {
      pushed.current = false;
      close();
    };
    window.addEventListener('popstate', onPop);
    return () => {
      window.removeEventListener('popstate', onPop);
      if (pushed.current && (window.history.state as Record<string, unknown> | null)?.[stateKey]) {
        pushed.current = false;
        window.history.back();
      }
    };
  }, [open, close, stateKey]);
}
