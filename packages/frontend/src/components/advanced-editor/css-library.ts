/** 我们自己写的几套外观，套用后替换当前 CSS。部件名与对话页一致。
 * 顶栏和输入栏要点名才改得到；气泡自带底色和字色，不从外层继承，所以每套都要自己写。 */
export const CSS_LIBRARY = [
  {
    name: '夜航',
    css: `.bd-immersive, .bd-topbar, .bd-chat-input-wrap { --foreground: 193 30% 88%; --card: 199 45% 13%; --muted-foreground: 195 20% 68%; --border: 194 39% 26%; background: #0d1a24; color: #d8e6ea; }
.bd-immersive { background: linear-gradient(#0d1a24, #14303c); }
.bd-ai-msg { background: #12262f; border-color: #28505c; border-left: 3px solid #6fb3c0; color: #d8e6ea; }
.bd-user-msg { background: #1f3a47; border-color: #35606f; color: #eaf4f5; }`,
  },
  {
    name: '信笺',
    css: `.bd-immersive, .bd-topbar, .bd-chat-input-wrap { --foreground: 31 25% 18%; --card: 41 100% 97%; --muted-foreground: 31 18% 38%; --border: 39 42% 75%; background: #f3ead8; color: #3a2f23; }
.bd-ai-msg { background: #fffaf0; border-color: #d9c6a3; border-radius: 6px; color: #3a2f23; }
.bd-user-msg { background: #e7d5b2; border-color: #cdb588; color: #3a2f23; }`,
  },
  {
    name: '霓虹',
    css: `.bd-immersive, .bd-topbar, .bd-chat-input-wrap { --foreground: 262 100% 95%; --card: 258 45% 13%; --muted-foreground: 262 30% 72%; --border: 274 50% 34%; background: #120c1f; color: #efe6ff; }
.bd-ai-msg { background: #1b1230; border-color: #b04bff; color: #efe6ff; box-shadow: 0 0 14px rgba(176, 75, 255, 0.33); }
.bd-user-msg { background: #2a1a47; border-color: #6d3fb0; color: #efe6ff; }`,
  },
] as const;
