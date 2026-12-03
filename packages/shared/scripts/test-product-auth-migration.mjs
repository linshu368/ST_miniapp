import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Runs PostgreSQL in memory; never opens a network connection or reads deployment credentials.
const db = new PGlite();
try {
  const version = await db.query('SHOW server_version');
  console.log(`Isolated PostgreSQL ${version.rows[0].server_version}`);
  for (const path of [
    '../migrations/fixtures/product_auth_harness.sql',
    '../migrations/20261129_product_email_auth.sql',
    '../migrations/tests/20261129_product_email_auth.sql',
    '../migrations/20261129_product_telegram_auth.sql',
    '../migrations/tests/20261129_product_telegram_auth.sql',
  ]) {
    await db.exec(await readFile(new URL(path, import.meta.url), 'utf8'));
    console.log(`Passed ${path.split('/').at(-1)}`);
  }
  await db.exec('SET ROLE authenticated');
  await assert.rejects(db.query('SELECT * FROM app_core.auth_sessions'), /permission denied/);
  await assert.rejects(
    db.query("SELECT * FROM app_core.read_product_session(repeat('a',64))"),
    /permission denied/
  );
  await db.exec('RESET ROLE');
  console.log(
    'Product auth SQL, identity boundaries, recovery fence, session limits and ACL passed.'
  );
} finally {
  await db.close();
}
