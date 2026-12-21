import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRawSqlSource } from './check-raw-sql-guard.mjs';

test('passes valid queryRestShapedRows calls (SELECT, read-only WITH, DML RETURNING)', () => {
  const source = `
    import { Prisma } from '@prisma/client';
    import { queryRestShapedRows, callDbFunction } from '../lib/db.js';
    async function ok(id: string) {
      await queryRestShapedRows(Prisma.sql\`select * from app_core.users where id = \${id}::uuid\`, sig);
      await queryRestShapedRows(Prisma.sql\`
        -- update selected model
        update app_core.user_preferences
        set selected_model_id = \${id}
        where user_id = \${id}::uuid
        returning *
      \`, sig);
      await queryRestShapedRows(Prisma.sql\`
        insert into app_core.user_preferences (user_id)
        values (\${id}::uuid)
        on conflict (user_id) do nothing
        returning *
      \`, sig);
      await queryRestShapedRows(Prisma.sql\`
        with filtered as (select id from app_core.users)
        select id from filtered
      \`, sig);
      await callDbFunction(Prisma.sql\`traffic.enter_user(\${id}::text)\`, sig);
    }
  `;
  assert.deepEqual(inspectRawSqlSource(source, 'packages/backend/src/sample.ts'), []);
});

test('rejects DML without RETURNING in queryRestShapedRows', () => {
  const source = `
    await queryRestShapedRows(
      Prisma.sql\`update app_core.user_preferences set selected_model_id = 'a' where user_id = \${id}::uuid\`,
      sig
    );
  `;
  const problems = inspectRawSqlSource(source, 'packages/backend/src/sample.ts');
  assert.equal(problems.length, 1);
  assert.equal(problems[0].rule, 'raw-sql-dml-missing-returning');
});

test('rejects trailing semicolon in queryRestShapedRows and callDbFunction', () => {
  const source = `
    await queryRestShapedRows(Prisma.sql\`select 1 from app_core.users;\`, sig);
    await callDbFunction(Prisma.sql\`traffic.enter_user(\${id}::text);\`, sig);
  `;
  const problems = inspectRawSqlSource(source, 'packages/backend/src/sample.ts');
  assert.deepEqual(
    problems.map((p) => p.rule),
    ['raw-sql-trailing-semicolon', 'db-fn-trailing-semicolon']
  );
});

test('rejects nested WITH containing DML inside queryRestShapedRows', () => {
  const source = `
    const query = Prisma.sql\`
      with updated as (
        update app_core.user_preferences set selected_model_id = 'a' returning *
      )
      select * from updated
    \`;
    await queryRestShapedRows(query, sig);
  `;
  const problems = inspectRawSqlSource(source, 'packages/backend/src/sample.ts');
  assert.equal(problems.length, 1);
  assert.equal(problems[0].rule, 'raw-sql-nested-dml-cte');
});

test('rejects leading SELECT or unqualified name in callDbFunction', () => {
  const source = `
    await callDbFunction(Prisma.sql\`select traffic.enter_user(\${id}::text)\`, sig);
    await callDbFunction(Prisma.sql\`enter_user(\${id}::text)\`, sig);
  `;
  const problems = inspectRawSqlSource(source, 'packages/backend/src/sample.ts');
  assert.deepEqual(
    problems.map((p) => p.rule),
    ['db-fn-no-leading-select', 'db-fn-schema-qualified']
  );
});

test('rejects regression of queryRestShapedRows wrapper back to subquery FROM', () => {
  const badDb = `
    export async function queryRestShapedRows(query, signal) {
      const rows = await untilAborted(
        prisma.$queryRaw\`select to_jsonb(q) as row from (\${query}) q\`,
        signal
      );
      return rows.map(({ row }) => row);
    }
  `;
  const problems = inspectRawSqlSource(badDb, 'packages/backend/src/lib/db.ts');
  assert.ok(problems.some((p) => p.rule === 'db-wrapper-no-subquery-from'));
  assert.ok(problems.some((p) => p.rule === 'db-wrapper-cte-invariant'));
});
