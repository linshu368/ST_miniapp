import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { THEME_SCRIPT } from './src/lib/appearance/theme';

const source = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const webBoundary: Plugin = {
  name: 'web-runtime-boundary',
  generateBundle() {
    const forbidden = [...this.getModuleIds()].filter((id) =>
      /\/node_modules\/(next|@telegram-apps)\//.test(id.replaceAll('\\', '/'))
    );
    if (forbidden.length) this.error(`Web contains a host-specific runtime: ${forbidden[0]}`);
  },
};

export default defineConfig(({ command, mode }) => {
  // Only public variables may enter a browser build. Never inline the host process environment.
  const targetSurface =
    mode === 'android' || process.env.APP_SURFACE === 'android' ? 'android' : 'web';
  const environment = loadEnv(mode, source('.'), 'NEXT_PUBLIC_');
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith('NEXT_PUBLIC_') && value !== undefined) environment[key] = value;
  }
  if (!environment.NEXT_PUBLIC_API_URL)
    throw new Error(`NEXT_PUBLIC_API_URL is required for ${targetSurface}`);
  environment.NEXT_PUBLIC_APP_SURFACE = targetSurface;
  if (targetSurface === 'android' && process.env.NEXT_PUBLIC_APP_BUNDLE_VERSION) {
    environment.NEXT_PUBLIC_APP_BUNDLE_VERSION = process.env.NEXT_PUBLIC_APP_BUNDLE_VERSION;
  }
  // 使用 --mode android 时 mode !== 'production'，按 command === 'build' 保证产出生产模式 React 代码。
  const nodeEnv = command === 'build' && mode !== 'development' ? 'production' : 'development';
  return {
    root: source('web'),
    envDir: source('.'),
    // Web-only static files (icons, share image); the Mini App build does not serve them.
    publicDir: source('web/public'),
    plugins: [
      react(),
      webBoundary,
      {
        name: 'web-theme-before-paint',
        transformIndexHtml: () => [
          {
            tag: 'script',
            attrs: { id: 'web-theme' },
            children: THEME_SCRIPT,
            injectTo: 'head-prepend',
          },
        ],
      },
    ],
    resolve: {
      alias: [
        { find: /^next\/navigation$/, replacement: source('src/web/navigation.ts') },
        { find: /^next\/link$/, replacement: source('src/web/link.tsx') },
        { find: /^next\/image$/, replacement: source('src/web/image.tsx') },
        { find: /^next\/dynamic$/, replacement: source('src/web/dynamic.tsx') },
        { find: /^@sentry\/nextjs$/, replacement: '@sentry/react' },
        { find: /^@telegram-apps\/sdk-react$/, replacement: source('src/web/telegram-sdk.ts') },
        { find: '@', replacement: source('src') },
      ],
    },
    define: {
      'process.env': JSON.stringify({
        ...environment,
        NODE_ENV: nodeEnv,
      }),
    },
    build: {
      outDir: targetSurface === 'android' ? source('dist-android') : source('dist-web'),
      emptyOutDir: true,
      target: ['es2020', 'safari15'],
      ...(targetSurface === 'android' ? { sourcemap: 'hidden' as const } : {}),
    },
    server: {
      host: '127.0.0.1',
      port: 3004,
      proxy: {
        '/api/lobby-characters': {
          target: environment.NEXT_PUBLIC_API_URL,
          changeOrigin: true,
          rewrite: (path) => path.replace('/api/lobby-characters', '/api/characters'),
        },
      },
    },
  };
});
