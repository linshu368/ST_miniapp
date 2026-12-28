/** 我们自己写的几套外观，套用后替换当前 CSS。部件名与对话页一致。 */
export const CSS_LIBRARY = [
  {
    name: '夜航',
    css: `.bd-immersive { background: linear-gradient(#0d1a24, #14303c); color: #d8e6ea; }
.bd-topbar { border-color: rgba(130, 190, 196, 0.25); }
.bd-ai-msg { border-left: 3px solid #6fb3c0; padding-left: 14px; }
.bd-user-msg { background: #1f3a47; border-color: #35606f; color: #eaf4f5; }`,
  },
  {
    name: '信笺',
    css: `.bd-immersive { background: #f3ead8; color: #3a2f23; }
.bd-topbar { border-color: #d9c6a3; }
.bd-ai-msg { background: #fffaf0; border: 1px solid #d9c6a3; border-radius: 6px; padding: 14px 16px; }
.bd-user-msg { background: #e7d5b2; border-color: #cdb588; color: #3a2f23; }`,
  },
  {
    name: '霓虹',
    css: `.bd-immersive { background: #120c1f; color: #efe6ff; }
.bd-topbar { border-color: rgba(176, 75, 255, 0.35); }
.bd-ai-msg { border: 1px solid #b04bff; border-radius: 14px; padding: 14px 16px; box-shadow: 0 0 14px rgba(176, 75, 255, 0.33); }
.bd-user-msg { background: #2a1a47; border-color: #6d3fb0; color: #efe6ff; }`,
  },
] as const;
