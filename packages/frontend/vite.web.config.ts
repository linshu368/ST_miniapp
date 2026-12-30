import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { SIDE_NAV_SCRIPT } from './src/lib/appearance/side-nav';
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
  // 与 next.config.mjs / android-apk-build.yml 对齐：只要配置了合法 collector URL 且未显式关闭，
  // 自动补齐开关、环境与 release 回退，避免 Vercel Web 构建因漏配非敏感开关而静默不上报。
  const hasGrafanaCollectorUrl = Boolean(environment.NEXT_PUBLIC_GRAFANA_COLLECTOR_URL?.trim());
  if (hasGrafanaCollectorUrl && environment.NEXT_PUBLIC_GRAFANA_ENABLED === undefined) {
    environment.NEXT_PUBLIC_GRAFANA_ENABLED = 'true';
  }
  if (hasGrafanaCollectorUrl && !environment.NEXT_PUBLIC_GRAFANA_ENVIRONMENT) {
    environment.NEXT_PUBLIC_GRAFANA_ENVIRONMENT =
      process.env.VERCEL_ENV === 'production' || (command === 'build' && mode !== 'development')
        ? 'production'
        : 'test';
  }
  if (!environment.NEXT_PUBLIC_GRAFANA_RELEASE) {
    const inferredRelease =
      process.env.VERCEL_GIT_COMMIT_SHA ||
      process.env.SENTRY_RELEASE ||
      environment.NEXT_PUBLIC_APP_BUNDLE_VERSION ||
      (hasGrafanaCollectorUrl ? `${targetSurface}-unknown` : '');
    if (inferredRelease) environment.NEXT_PUBLIC_GRAFANA_RELEASE = inferredRelease;
  }
  const apiOrigin = (() => {
    try {
      return new URL(environment.NEXT_PUBLIC_API_URL).origin;
    } catch {
      return '';
    }
  })();
  const storageOrigin = (() => {
    try {
      return environment.NEXT_PUBLIC_SUPABASE_URL
        ? new URL(environment.NEXT_PUBLIC_SUPABASE_URL).origin
        : '';
    } catch {
      return '';
    }
  })();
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
        transformIndexHtml: (html) => ({
          // Android APK 本地壳没有 /growth-api/sdk.js 路由，构建时剥离避免每次启动必发 404。
          html:
            targetSurface === 'android'
              ? html.replace(/<script\s+async\s+src="\/growth-api\/sdk\.js"><\/script>\s*/i, '')
              : html,
          tags: [
            ...(apiOrigin
              ? [
                  {
                    tag: 'link',
                    attrs: { rel: 'preconnect', href: apiOrigin, crossorigin: 'anonymous' },
                    injectTo: 'head-prepend' as const,
                  },
                  {
                    tag: 'link',
                    attrs: { rel: 'dns-prefetch', href: apiOrigin },
                    injectTo: 'head-prepend' as const,
                  },
                ]
              : []),
            ...(storageOrigin && storageOrigin !== apiOrigin
              ? [
                  {
                    tag: 'link',
                    attrs: { rel: 'preconnect', href: storageOrigin, crossorigin: 'anonymous' },
                    injectTo: 'head-prepend' as const,
                  },
                  {
                    tag: 'link',
                    attrs: { rel: 'dns-prefetch', href: storageOrigin },
                    injectTo: 'head-prepend' as const,
                  },
                ]
              : []),
            {
              tag: 'script',
              attrs: { id: 'web-theme' },
              children: `${THEME_SCRIPT};${SIDE_NAV_SCRIPT}`,
              injectTo: 'head-prepend' as const,
            },
          ],
        }),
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
      __SENTRY_DEBUG__: false,
      __SENTRY_TRACING__: true,
      __RRWEB_EXCLUDE_IFRAME__: true,
      __RRWEB_EXCLUDE_SHADOW_DOM__: true,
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
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id))
              return 'vendor-react';
            if (/[\\/]node_modules[\\/]@radix-ui[\\/]/.test(id)) return 'vendor-radix';
            if (/[\\/]node_modules[\\/]@tanstack[\\/]/.test(id)) return 'vendor-query';
            if (/[\\/]node_modules[\\/]@sentry[\\/]/.test(id)) return 'vendor-sentry';
            return undefined;
          },
        },
      },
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
