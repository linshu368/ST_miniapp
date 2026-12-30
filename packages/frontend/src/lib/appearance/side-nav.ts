const SIZE_KEY = 'st_side_nav';

/** 首屏之前执行，收起过侧栏的人打开时不会先宽后窄地跳一下。 */
export const SIDE_NAV_SCRIPT = `try{var s=localStorage.getItem('${SIZE_KEY}');if(s==='mini'||s==='full')document.documentElement.dataset.sideNav=s}catch(e){}`;

export function rememberSideNav(size: 'mini' | 'full'): void {
  document.documentElement.dataset.sideNav = size;
  try {
    window.localStorage.setItem(SIZE_KEY, size);
  } catch {
    // 存不下就只管这一次
  }
}
