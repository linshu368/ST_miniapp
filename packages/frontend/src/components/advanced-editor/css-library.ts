/** 我们自己写的几套外观，套用后替换当前 CSS。部件名与对话页一致。
 * 气泡自带底色和字色，不从外层继承，所以每套都要自己写。 */
export const CSS_LIBRARY = [
  {
    name: '夜航',
    css: `.bd-immersive { background: linear-gradient(#0d1a24, #14303c); color: #d8e6ea; }
.bd-topbar { border-color: rgba(130, 190, 196, 0.25); }
.bd-ai-msg { background: #12262f; border-color: #28505c; border-left: 3px solid #6fb3c0; color: #d8e6ea; }
.bd-user-msg { background: #1f3a47; border-color: #35606f; color: #eaf4f5; }`,
  },
  {
    name: '信笺',
    css: `.bd-immersive { background: #f3ead8; color: #3a2f23; }
.bd-topbar { border-color: #d9c6a3; }
.bd-ai-msg { background: #fffaf0; border-color: #d9c6a3; border-radius: 6px; color: #3a2f23; }
.bd-user-msg { background: #e7d5b2; border-color: #cdb588; color: #3a2f23; }`,
  },
  {
    name: '霓虹',
    css: `.bd-immersive { background: #120c1f; color: #efe6ff; }
.bd-topbar { border-color: rgba(176, 75, 255, 0.35); }
.bd-ai-msg { background: #1b1230; border-color: #b04bff; color: #efe6ff; box-shadow: 0 0 14px rgba(176, 75, 255, 0.33); }
.bd-user-msg { background: #2a1a47; border-color: #6d3fb0; color: #efe6ff; }`,
  },
] as const;
