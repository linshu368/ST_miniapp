import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { withSentryConfig } from '@sentry/nextjs';
import { resolvePublicApiUrl } from './resolve-public-api-url.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const sentryRelease = process.env.SENTRY_RELEASE || process.env.VERCEL_GIT_COMMIT_SHA;
// All browser observability describes this build.
const telemetryRelease =
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.NEXT_PUBLIC_GRAFANA_RELEASE ||
  sentryRelease ||
  '';
process.env.NEXT_PUBLIC_GRAFANA_RELEASE = telemetryRelease;
const hasSentryUploadConfig = Boolean(
  process.env.SENTRY_ORG && process.env.SENTRY_PROJECT && process.env.SENTRY_AUTH_TOKEN
);

const publicApiUrl = resolvePublicApiUrl();
// Next 不会覆盖 Vercel 已注入的 NEXT_PUBLIC_*，必须先写回 process.env 才能内联进 bundle。
process.env.NEXT_PUBLIC_API_URL = publicApiUrl;

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Local UI tooling uses its own cache so a preview never overwrites a normal build.
  ...(process.env.NODE_ENV === 'development' && process.env.ST_UI_PREVIEW_MODE
    ? {
        distDir: process.env.ST_UI_PREVIEW_MODE === 'test' ? '.next-ui-test' : '.next-ui-preview',
        typescript: { tsconfigPath: 'tsconfig.ui-preview.json' },
      }
    : {}),
  env: {
    NEXT_PUBLIC_API_URL: publicApiUrl,
    NEXT_PUBLIC_GRAFANA_RELEASE: telemetryRelease,
  },
  // M4 容器化：产出 .next/standalone 自包含运行时（含 server.js + 最小 node_modules）。
  output: 'standalone',
  // monorepo 下必须显式指定 trace root 到仓库根（packages/frontend 上两级），
  // 否则 standalone 文件追踪可能漏掉 workspace 依赖（@miniapp/shared 等）。
  experimental: {
    outputFileTracingRoot: join(__dirname, '../..'),
    optimizePackageImports: [
      'lucide-react',
      '@radix-ui/react-checkbox',
      '@radix-ui/react-dialog',
      '@radix-ui/react-popover',
      '@radix-ui/react-scroll-area',
      '@radix-ui/react-select',
      '@radix-ui/react-slot',
      '@radix-ui/react-switch',
      '@radix-ui/react-tabs',
    ],
  },
  transpilePackages: ['@miniapp/shared', '@miniapp/reply-renderer'],
  // 冷启动落地页：有对话记录的用户进「对话」，其余进角色大厅。cookie 由前端读到会话后写入
  // （src/lib/landing-route.ts，名称与取值须一致）。两条规则条件互斥。
  // Return the existing static document; Providers captures query/hash before URL canonicalization.
  async rewrites() {
    // beforeFiles keeps matching: use mutually exclusive cookie conditions.
    const apiOrigin = publicApiUrl ? publicApiUrl.replace(/\/+$/, '') : '';
    return {
      beforeFiles: [
        {
          source: '/dl/android/:path*',
          destination: 'https://dl.themijing.com/android/:path*',
        },
        ...(apiOrigin
          ? [
              {
                source: '/pay-bridge/:token',
                destination: `${apiOrigin}/api/payment/bridge/:token`,
              },
            ]
          : []),
        {
          source: '/',
          has: [{ type: 'cookie', key: 'st_landing', value: 'chats' }],
          destination: '/chats',
        },
        {
          source: '/',
          missing: [{ type: 'cookie', key: 'st_landing', value: 'chats' }],
          destination: '/characters',
        },
      ],
    };
  },
  webpack: (config) => {
    config.resolve.extensionAlias = {
      '.js': ['.ts', '.tsx', '.js', '.jsx'],
      '.mjs': ['.mts', '.mjs'],
    };
    return config;
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  release: {
    name: sentryRelease,
    create: hasSentryUploadConfig,
  },
  sourcemaps: {
    disable: !hasSentryUploadConfig,
    deleteSourcemapsAfterUpload: true,
  },
  telemetry: false,
  silent: !hasSentryUploadConfig,
  webpack: {
    autoInstrumentServerFunctions: false,
    autoInstrumentMiddleware: false,
    autoInstrumentAppDirectory: false,
    treeshake: {
      removeDebugLogging: true,
      excludeReplayIframe: false,
    },
  },
});
