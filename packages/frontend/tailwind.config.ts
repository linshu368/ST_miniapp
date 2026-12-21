import type { Config } from 'tailwindcss';
import animate from 'tailwindcss-animate';

const config: Config = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    container: {
      center: true,
      padding: '1rem',
      screens: {
        '2xl': '1400px',
      },
    },
    extend: {
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        /** 畅聊（免费模型）专用强调色，和主色金区分开 */
        'free-zone': 'hsl(var(--free-zone) / <alpha-value>)',
        /** 工具箱「补充设定」的模块色，和主色金区分两个模块 */
        mauve: 'hsl(var(--mauve) / <alpha-value>)',
        /** 工具箱「回复要求」（作者设计）的模块色 */
        guide: 'hsl(var(--guide) / <alpha-value>)',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        // 扩展语义色：shadcn 那套没有对应位的几支。带 <alpha-value> 以支持 bg-rose/20 这类写法。
        bubble: {
          user: 'hsl(var(--bubble-user) / <alpha-value>)',
        },
        'reply-style': 'hsl(var(--reply-style) / <alpha-value>)',
        rose: {
          DEFAULT: 'hsl(var(--rose) / <alpha-value>)',
          fill: 'hsl(var(--rose-fill) / <alpha-value>)',
        },
        success: 'hsl(var(--success) / <alpha-value>)',
        warn: 'hsl(var(--warn) / <alpha-value>)',
        glow: 'hsl(var(--glow) / <alpha-value>)',
        // 页面底色、卡片底与抽屉遮罩：昼夜各有取值，见 globals.css。
        page: 'var(--page)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        overlay: 'var(--overlay)',
      },
      borderRadius: {
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
      },
    },
  },
  plugins: [animate],
};

export default config;
