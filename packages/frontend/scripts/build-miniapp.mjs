import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { relative, resolve } from 'node:path';

const frontendRoot = fileURLToPath(new URL('..', import.meta.url));
const previousStandalone = resolve(frontendRoot, '.next', 'standalone');

if (process.platform === 'win32') {
  if (relative(frontendRoot, previousStandalone) !== '.next\\standalone')
    throw new Error('Unexpected standalone cleanup path');
  // Next 14's recursiveDelete follows Windows junctions back into pnpm's store.
  // Node rm removes links themselves, so the next build cannot erase installed dependencies.
  // https://github.com/vercel/next.js/issues/82157
  await rm(previousStandalone, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
}

const require = createRequire(import.meta.url);
const result = spawnSync(
  process.execPath,
  [require.resolve('next/dist/bin/next'), 'build', ...process.argv.slice(2)],
  { cwd: frontendRoot, stdio: 'inherit' }
);
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
