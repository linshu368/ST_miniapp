#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(pkgRoot, '../frontend/dist-android');
const indexHtml = join(distDir, 'index.html');

if (!existsSync(indexHtml)) {
  console.error(
    `[android:sync] Missing ${indexHtml}. Run "pnpm --filter @miniapp/frontend build:android" first.`
  );
  process.exit(1);
}

// 同步进 APK 之前剥离 .map，避免 sourcemap 打进安装包膨胀体积。
function stripSourceMaps(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      stripSourceMaps(full);
    } else if (entry.name.endsWith('.map')) {
      rmSync(full, { force: true });
    }
  }
}

stripSourceMaps(distDir);

const require = createRequire(import.meta.url);
const capCliEntry = require.resolve('@capacitor/cli/bin/capacitor');
execFileSync(process.execPath, [capCliEntry, 'sync', 'android'], {
  cwd: pkgRoot,
  stdio: 'inherit',
});
