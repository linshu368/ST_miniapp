/**
 * 作者写的网页（引导页、独立小网页）里最先执行的几段脚本，用老语法写成字符串：
 * 它们直接进 srcdoc，不经过打包，要能在旧系统的 WebView 里跑。
 *
 * 为什么要这些：沙箱挡得住登录信息，但 Telegram 和安卓壳会把原生接口注入到所有子窗口，沙箱管不到。
 * 单遮一层不够——作者可以再开一个没遮过的子窗口。所以遮挡之外，还要不让它开子窗口
 * （外层和内层的 CSP 拦跳转和外链，GUARD 拦 srcdoc、空白页和影子树里的）。
 * 三个浏览器内核、24 种绕法的回归在 ui-tests/tests/advanced-frame.spec.ts，改这里必须跑。
 */

/** 遮住原生接口。iOS 的 window.webkit 不能改，只能把它的发送方法和列表换掉。 */
const MASK = `(function () {
  try {
    var kit = window.webkit, handlers = kit && kit.messageHandlers;
    if (handlers) {
      try {
        Object.defineProperty(Object.getPrototypeOf(handlers.performAction), 'postMessage', {
          value: function () {}, writable: false, configurable: false,
        });
      } catch (e) {}
      Object.defineProperty(Object.getPrototypeOf(kit), 'messageHandlers', {
        value: undefined, writable: false, configurable: false,
      });
    }
  } catch (e) {}
  ['TelegramWebviewProxy', 'TelegramWebviewProxyMessage', 'webkit', 'androidBridge'].forEach(function (key) {
    try { delete window[key]; } catch (e) {}
    try {
      Object.defineProperty(window, key, { value: undefined, writable: false, configurable: false });
    } catch (e) {}
  });
})();`;

/** 插进来的子窗口立刻移除。用到的内置方法先存好，作者改了原型也不受影响。 */
const GUARD = `(function () {
  var bad = 'iframe,frame,object,embed,portal,fencedframe';
  var apply = Reflect.apply;
  var observe = MutationObserver.prototype.observe;
  var remove = Element.prototype.remove;
  var matches = Element.prototype.matches;
  var findIn = Element.prototype.querySelectorAll;
  var findInRoot = DocumentFragment.prototype.querySelectorAll;
  var shadowOf = Object.getOwnPropertyDescriptor(Element.prototype, 'shadowRoot').get;
  function drop(node) { apply(remove, node, []); }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (apply(matches, node, [bad])) { drop(node); return; }
    var all = apply(findIn, node, ['*']);
    scanShadow(node);
    for (var i = 0; i < all.length; i++) {
      if (apply(matches, all[i], [bad])) drop(all[i]);
      else scanShadow(all[i]);
    }
  }
  function scanShadow(node) {
    var root = apply(shadowOf, node, []);
    if (root) watch(root);
  }
  var observer = new MutationObserver(function (records) {
    for (var i = 0; i < records.length; i++) {
      var added = records[i].addedNodes;
      for (var j = 0; j < added.length; j++) scan(added[j]);
    }
  });
  function watch(root) {
    apply(observe, observer, [root, { childList: true, subtree: true }]);
    var found = root.nodeType === 9 ? [] : apply(findInRoot, root, [bad]);
    for (var i = 0; i < found.length; i++) drop(found[i]);
  }
  watch(document);
  function lock(target, key, value) {
    Object.defineProperty(target, key, { value: value, writable: false, configurable: false });
  }
  var attachShadow = Element.prototype.attachShadow;
  lock(Element.prototype, 'attachShadow', function (options) {
    var root = apply(attachShadow, this, [options]);
    watch(root);
    return root;
  });
  function withoutShadow(html) { return String(html).replace(/shadowrootmode/gi, 'data-x'); }
  ['write', 'writeln'].forEach(function (key) {
    var original = Document.prototype[key];
    lock(Document.prototype, key, function () {
      return apply(original, this, [withoutShadow([].slice.call(arguments).join(''))]);
    });
  });
  [Element.prototype, ShadowRoot.prototype].forEach(function (target) {
    var original = target.setHTMLUnsafe;
    if (original) lock(target, 'setHTMLUnsafe', function (html) {
      return apply(original, this, [withoutShadow(html)]);
    });
  });
  if (Document.parseHTMLUnsafe) lock(Document, 'parseHTMLUnsafe', undefined);
})();`;

/** 复制不走系统剪贴板，直接交给外层；沙箱里读不了的存储换成只活在这一页的替身。 */
const BRIDGE = `(function () {
  var send = window.parent.postMessage.bind(window.parent);
  function post(type, value) { send({ type: type, value: value }, '*'); }
  function copied(text) {
    text = String(text == null ? '' : text);
    if (text) post('copy', text);
    return Boolean(text);
  }
  function memory() {
    var data = Object.create(null);
    return {
      getItem: function (key) { return key in data ? data[key] : null; },
      setItem: function (key, value) { data[key] = String(value); },
      removeItem: function (key) { delete data[key]; },
      clear: function () { data = Object.create(null); },
      key: function (index) { return Object.keys(data)[index] || null; },
      get length() { return Object.keys(data).length; },
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function (key) {
    try { Object.defineProperty(window, key, { value: memory(), configurable: true }); } catch (e) {}
  });
  try {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: function (text) { copied(text); return Promise.resolve(); },
        write: function (items) {
          return Promise.all([].map.call(items || [], function (item) {
            return item.getType('text/plain')
              .then(function (blob) { return blob.text(); })
              .then(copied, function () {});
          })).then(function () {});
        },
        readText: function () { return Promise.reject(new Error('not allowed')); },
      },
    });
  } catch (e) {}
  var execCommand = Document.prototype.execCommand;
  Document.prototype.execCommand = function (command) {
    if (String(command).toLowerCase() !== 'copy')
      return execCommand ? execCommand.apply(this, arguments) : false;
    var field = document.activeElement;
    var text = field && typeof field.value === 'string' && typeof field.selectionStart === 'number'
      ? field.value.slice(field.selectionStart, field.selectionEnd)
      : String(window.getSelection() || '');
    // 没选中文字时交回浏览器：靠 copy 事件自己写内容的卡能拿到成功，不弹开局条（春水实测如此）
    return copied(text) || (execCommand ? execCommand.apply(this, arguments) : false);
  };
  var zoom = window.__ADVANCED_ZOOM__;
  if (!zoom) return;
  delete window.__ADVANCED_ZOOM__;
  var last = 0, chased = 0;
  function measure() {
    var body = document.body;
    if (!body) return;
    var height = Math.ceil(Math.max(body.getBoundingClientRect().bottom, body.scrollHeight * zoom));
    if (height === last) return;
    // 按「一屏高」写的内容会和窗口互相追着变高，连着几次就改成按内容算
    chased = last && height > last && Math.abs(window.innerHeight - last) <= 1 ? chased + 1 : 0;
    if (chased === 3) document.documentElement.setAttribute('data-fit', '');
    last = height;
    post('height', height);
  }
  function resize() { document.body.style.zoom = zoom; measure(); }
  function start() {
    resize();
    window.addEventListener('message', function (event) {
      var data = event.data;
      if (event.source !== window.parent || !data || data.type !== 'zoom' || !(data.value > 0)) return;
      zoom = data.value;
      resize();
    });
    if (window.ResizeObserver) new ResizeObserver(measure).observe(document.body);
    new MutationObserver(measure).observe(document.body, { childList: true, subtree: true, attributes: true });
    window.addEventListener('load', measure);
    window.addEventListener('resize', measure);
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();`;

/**
 * 网页里的链接由这里接管。srcdoc 里的 `#目录` 会按外层网址拼成完整地址，浏览器当成跳转，
 * 被 CSP 拦下后整页变成「网页无法打开」；外链同理。目录改成滚过去，其他的不跳。
 * 挂在 window 的冒泡阶段：作者自己处理过的（preventDefault、return false）不再管。
 */
const LINKS = `(function () {
  window.addEventListener('click', function (event) {
    if (event.defaultPrevented) return;
    var path = event.composedPath(), link = null;
    for (var i = 0; i < path.length && !link; i++)
      if (path[i].nodeType === 1 && path[i].matches('a[href], area[href]')) link = path[i];
    var href = link && link.getAttribute('href').trim();
    if (!link || /^javascript:/i.test(href)) return;
    event.preventDefault();
    if (href.charAt(0) !== '#') return;
    var id = href.slice(1);
    try { id = decodeURIComponent(id); } catch (e) {}
    var target = id && (document.getElementById(id) || document.getElementsByName(id)[0]);
    if (target) target.scrollIntoView();
    else if (!id || id.toLowerCase() === 'top') window.scrollTo(0, 0);
  });
})();`;

const INNER_POLICY = `<meta http-equiv="Content-Security-Policy" content="frame-src 'none'; object-src 'none'; form-action 'none'">`;
const VIEWPORT = '<meta name="viewport" content="width=device-width,initial-scale=1">';
/** 独立小网页的高度跟内容走：顶层块写死的高度改成自适应，超宽裁掉（春水如此） */
const FIT_STYLE =
  '<style>html,body{height:auto!important;overflow:hidden!important}body{margin:0}body>div,body>main,body>section{height:auto!important}html[data-fit] body,html[data-fit] body>*{min-height:0!important}</style>';

const script = (code: string) => `<script>${code}</script>`;

const STYLE_BLOCK = /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi;
/** 网址里可能带分号（`wght@400;700`），引号和括号里的要整个跳过 */
const IMPORT = /@import\s+(?:url\(\s*(["']?)(.*?)\1\s*\)|(["'])(.*?)\3)[^;]*;?/gi;
const LINK = /<link\b[^>]*>/gi;

/**
 * 作者引的网上字体挪到整页画完以后再要。浏览器会等样式表到齐才画，国内连 Google 字体常要十几秒，
 * 这段时间引导页是一片空白，或者先露出没有样式的黑字。只挪字体：别的外链样式多半管排版，照旧先等。
 */
function lateFonts(html: string): { html: string; load: string } {
  const fonts: string[] = [];
  const take = (href: string): boolean => {
    if (!/^(?:https?:)?\/\/\S*font/i.test(href)) return false;
    const google = /^(?:https?:)?\/\/fonts\.googleapis\.com\/[^#]*\?/i.test(href);
    fonts.push(google && !/[?&]display=/i.test(href) ? `${href}&display=swap` : href);
    return true;
  };
  const rest = html
    .replace(STYLE_BLOCK, (_, open: string, css: string, close: string) => {
      const kept = css.replace(IMPORT, (rule, _q, url?: string, _q2?: string, quoted?: string) =>
        take((url ?? quoted ?? '').trim()) ? '' : rule
      );
      return open + kept + close;
    })
    .replace(LINK, (tag) => {
      if (!/\brel\s*=\s*["']?stylesheet/i.test(tag)) return tag;
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
      const url = (href?.[1] ?? href?.[2] ?? href?.[3] ?? '').replace(/&amp;/gi, '&').trim();
      return take(url) ? '' : tag;
    });
  if (!fonts.length) return { html, load: '' };
  const list = JSON.stringify(fonts).replace(/</g, '\\u003c');
  // 先按打印样式要，到了再换成正式的：有的内核后插的样式表也会挡住画面
  const code = `window.addEventListener('load',function(){${list}.forEach(function(href){var link=document.createElement('link');link.rel='stylesheet';link.media='print';link.onload=function(){link.media='all'};link.href=href;document.head.appendChild(link)})});`;
  return { html: rest, load: script(code) };
}

/** zoom 是玩家字号的倍数，只有高度跟着内容走的小网页才有；引导页传 null */
export function advancedInnerPage(html: string, zoom: number | null): string {
  const page = lateFonts(html);
  const head = [
    '<meta charset="utf-8">',
    VIEWPORT,
    INNER_POLICY,
    script(MASK),
    script(GUARD),
    script(LINKS),
    script(`${zoom ? `window.__ADVANCED_ZOOM__=${zoom};` : ''}${BRIDGE}`),
    zoom ? FIT_STYLE : '',
    page.load,
  ].join('');
  // 作者自己的 <!DOCTYPE> 去掉换成我们的，后面的 <html>、<head>、<body> 浏览器会并进来
  return `<!DOCTYPE html>${head}${page.html.replace(/^\s*<!doctype[^>]*>/i, '')}`;
}

export const ADVANCED_FRAME_SANDBOX = 'allow-scripts allow-forms allow-modals allow-pointer-lock';

/** 我们自己的外壳：真正装作者网页的窗口在它里面，跳转和外链子窗口由外壳的 CSP 拦住。 */
export function advancedFrameDocument(html: string, zoom: number | null): string {
  const inner = JSON.stringify(advancedInnerPage(html, zoom)).replace(/</g, '\\u003c');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">${VIEWPORT}<meta http-equiv="Content-Security-Policy" content="frame-src 'none'"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block;overflow:hidden}</style></head><body>${script(
    `var frame=document.createElement('iframe');frame.setAttribute('sandbox','${ADVANCED_FRAME_SANDBOX}');frame.setAttribute('allow','autoplay');window.addEventListener('message',function(event){if(event.source===frame.contentWindow)window.parent.postMessage(event.data,'*');else if(event.source===window.parent)frame.contentWindow.postMessage(event.data,'*')});frame.srcdoc=${inner};document.body.appendChild(frame)`
  )}</body></html>`;
}
