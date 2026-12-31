import { originalStyle } from '@/lib/advanced-card/stage-ink';

/**
 * 把一块已经过滤好的 HTML 换成新内容，只动变了的节点。
 * 边写边显示时整块重写会让作者的入场动画反复播、图片闪、玩家点开的面板又合上。
 */
export function patchHtml(target: Element, html: string): void {
  const template = target.ownerDocument.createElement('template');
  template.innerHTML = html;
  patchChildren(target, template.content);
}

function patchChildren(target: Node, source: Node): void {
  const next = [...source.childNodes];
  next.forEach((node, index) => {
    const old = target.childNodes[index];
    if (!old) target.appendChild(node);
    else if (old.isEqualNode(node)) return;
    else if (sameShell(old, node)) patchChildren(old, node);
    else target.replaceChild(node, old);
  });
  while (target.childNodes.length > next.length) target.lastChild!.remove();
}

/** 标签和属性都一样，只是里面的内容不同；面板开合以玩家点的为准 */
function sameShell(old: Node, node: Node): boolean {
  if (old.nodeType !== 1 || node.nodeType !== 1) return false;
  const shells = [old, node].map((item) => {
    const shell = item.cloneNode(false) as Element;
    // 我们为了看得清换过的字色不算变化
    const style = originalStyle(item as Element);
    if (style === null) shell.removeAttribute('style');
    else shell.setAttribute('style', style);
    if (shell.localName === 'details') shell.removeAttribute('open');
    return shell;
  });
  return shells[0]!.isEqualNode(shells[1]!);
}
