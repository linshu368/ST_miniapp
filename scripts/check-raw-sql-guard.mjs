#!/usr/bin/env node
/**
 * 直连 Postgres 原始 SQL 静态门禁（queryRestShapedRows / callDbFunction）。
 *
 * 历史故障（2026-12-18 #1688）：queryRestShapedRows 曾用 `from (${query}) q` 包裹，
 * 导致 `update/insert ... returning *` 在 PostgreSQL 报 42601，而单测因 mock 了 helper
 * 未能拦住。本守门人在 CI 中静态扫描 `packages/backend/src` 所有调用点，阻断同类语法错误：
 *
 * 1. `lib/db.ts` 的 `queryRestShapedRows` 必须使用顶层 CTE `with q as (${query})` 包裹；
 * 2. `queryRestShapedRows` 入参禁止末尾分号、禁止无 RETURNING 的 DML、禁止嵌套 WITH 内含 DML；
 * 3. `callDbFunction` 入参禁止自带前缀 `select`、禁止末尾分号、必须写全限定函数名 `schema.fn(...)`。
 *
 * 本地运行：pnpm lint:raw-sql
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ts = createRequire(new URL('../packages/backend/package.json', import.meta.url))(
  'typescript'
);

const repoRoot = resolve(fileURLToPath(new URL('..', import.meta.url)));
const backendSrc = join(repoRoot, 'packages', 'backend', 'src');

function stripSqlComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\r\n]*/g, ' ')
    .trim();
}

function extractTemplateText(template) {
  if (ts.isNoSubstitutionTemplateLiteral(template)) return template.text;
  if (!ts.isTemplateExpression(template)) return null;
  let text = template.head.text;
  for (const span of template.templateSpans) {
    // 占位符替换为安全标识，避免吞掉两侧词边界或误拼关键字。
    text += ' __PARAM__ ' + span.literal.text;
  }
  return text;
}

function extractPrismaSql(expr, localSqlVars) {
  if (!expr) return null;
  if (ts.isParenthesizedExpression(expr)) return extractPrismaSql(expr.expression, localSqlVars);
  if (ts.isIdentifier(expr)) return localSqlVars.get(expr.text) ?? null;
  if (ts.isTaggedTemplateExpression(expr)) {
    const tag = expr.tag;
    const isPrismaSql =
      ts.isPropertyAccessExpression(tag) &&
      ts.isIdentifier(tag.expression) &&
      tag.expression.text === 'Prisma' &&
      tag.name.text === 'sql';
    if (isPrismaSql) return extractTemplateText(expr.template);
  }
  return null;
}

function inspectQueryRestShapedSql(rawSql, filePath, line) {
  const cleaned = stripSqlComments(rawSql);
  const problems = [];
  if (!cleaned) {
    problems.push({
      file: filePath,
      line,
      rule: 'raw-sql-empty',
      message: 'queryRestShapedRows 传入了空 SQL',
    });
    return problems;
  }
  if (/;\s*$/.test(cleaned)) {
    problems.push({
      file: filePath,
      line,
      rule: 'raw-sql-trailing-semicolon',
      message: 'queryRestShapedRows 的 SQL 不得带末尾分号（包入 WITH q AS (...) 会报 42601）',
    });
  }
  const lower = cleaned.toLowerCase();
  const leadMatch = /^(\(?)\s*([a-z]+)/.exec(lower);
  const lead = leadMatch?.[2] ?? '';
  if (!['select', 'with', 'insert', 'update', 'delete', 'values'].includes(lead)) {
    problems.push({
      file: filePath,
      line,
      rule: 'raw-sql-disallowed-statement',
      message: `queryRestShapedRows 仅支持 SELECT / WITH / INSERT / UPDATE / DELETE / VALUES，当前以 "${lead || cleaned.slice(0, 16)}" 开头`,
    });
    return problems;
  }
  if (['insert', 'update', 'delete'].includes(lead) && !/\breturning\b/.test(lower)) {
    problems.push({
      file: filePath,
      line,
      rule: 'raw-sql-dml-missing-returning',
      message:
        'queryRestShapedRows 中的 INSERT/UPDATE/DELETE 必须带 RETURNING 子句；无需返回行请改用 prisma.$executeRaw',
    });
  }
  if (
    lead === 'with' &&
    /\b(?:insert\s+into|update\s+[a-z_][a-z0-9_.]*|delete\s+from)\b/.test(lower)
  ) {
    problems.push({
      file: filePath,
      line,
      rule: 'raw-sql-nested-dml-cte',
      message:
        'queryRestShapedRows 外层已是 WITH q AS (...)，禁止在内部再写含 INSERT/UPDATE/DELETE 的嵌套 WITH（PostgreSQL 报 0A000）',
    });
  }
  return problems;
}

function inspectCallDbFunctionSql(rawSql, filePath, line) {
  const cleaned = stripSqlComments(rawSql);
  const problems = [];
  if (!cleaned) {
    problems.push({
      file: filePath,
      line,
      rule: 'db-fn-empty',
      message: 'callDbFunction 传入了空调用表达式',
    });
    return problems;
  }
  if (/;\s*$/.test(cleaned)) {
    problems.push({
      file: filePath,
      line,
      rule: 'db-fn-trailing-semicolon',
      message: 'callDbFunction 的函数调用不得带末尾分号',
    });
  }
  if (/^select\b/i.test(cleaned)) {
    problems.push({
      file: filePath,
      line,
      rule: 'db-fn-no-leading-select',
      message: 'callDbFunction 内部已包裹 `select ${call}`，入参不得再写前缀 SELECT（会报 42601）',
    });
  } else if (!/^[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*\s*\(/i.test(cleaned)) {
    problems.push({
      file: filePath,
      line,
      rule: 'db-fn-schema-qualified',
      message: 'callDbFunction 必须传入全限定函数调用（如 schema.fn_name(...)）',
    });
  }
  return problems;
}

function inspectDbWrapper(file, filePath, problems) {
  let checked = false;
  function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === 'queryRestShapedRows' && node.body) {
      checked = true;
      let sawCte = false;
      function scanBody(inner) {
        if (ts.isTaggedTemplateExpression(inner)) {
          const text = extractTemplateText(inner.template);
          if (text) {
            const lower = stripSqlComments(text).toLowerCase();
            if (
              /^with\s+q\s+as\s*\(\s*__param__\s*\)\s*select\s+to_jsonb\(q\)\s+as\s+row\s+from\s+q$/.test(
                lower
              )
            ) {
              sawCte = true;
            }
            if (/\bfrom\s*\(\s*__param__\s*\)/.test(lower)) {
              const { line } = file.getLineAndCharacterOfPosition(inner.getStart(file));
              problems.push({
                file: filePath,
                line: line + 1,
                rule: 'db-wrapper-no-subquery-from',
                message:
                  'queryRestShapedRows 禁止用 `from (${query}) q` 包裹（会导致 DML RETURNING 报 42601），必须使用 `with q as (${query})`',
              });
            }
          }
        }
        ts.forEachChild(inner, scanBody);
      }
      scanBody(node.body);
      if (!sawCte) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        problems.push({
          file: filePath,
          line: line + 1,
          rule: 'db-wrapper-cte-invariant',
          message:
            'queryRestShapedRows 必须保持 `with q as (${query}) select to_jsonb(q) as row from q` 顶层 CTE 形式',
        });
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!checked) {
    problems.push({
      file: filePath,
      line: 1,
      rule: 'db-wrapper-missing',
      message: 'packages/backend/src/lib/db.ts 中未找到 queryRestShapedRows 声明',
    });
  }
}

export function inspectRawSqlSource(source, filePath) {
  const normalizedPath = filePath.replaceAll('\\', '/');
  const file = ts.createSourceFile(normalizedPath, source, ts.ScriptTarget.Latest, true);
  const problems = [];

  if (normalizedPath.endsWith('/lib/db.ts') || normalizedPath === 'lib/db.ts') {
    inspectDbWrapper(file, normalizedPath, problems);
  }

  const localSqlVars = new Map();
  function collectLocalSql(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const sql = extractPrismaSql(node.initializer, localSqlVars);
      if (sql !== null) localSqlVars.set(node.name.text, sql);
    }
    ts.forEachChild(node, collectLocalSql);
  }
  collectLocalSql(file);

  function visitCalls(node) {
    if (ts.isCallExpression(node)) {
      const callee = ts.isIdentifier(node.expression)
        ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression)
          ? node.expression.name.text
          : null;
      if (callee === 'queryRestShapedRows' || callee === 'callDbFunction') {
        const rawSql = extractPrismaSql(node.arguments[0], localSqlVars);
        if (rawSql !== null) {
          const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
          if (callee === 'queryRestShapedRows') {
            problems.push(...inspectQueryRestShapedSql(rawSql, normalizedPath, line + 1));
          } else {
            problems.push(...inspectCallDbFunctionSql(rawSql, normalizedPath, line + 1));
          }
        }
      }
    }
    ts.forEachChild(node, visitCalls);
  }
  visitCalls(file);

  return problems;
}

function collectBackendFiles(dir) {
  const result = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      result.push(...collectBackendFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      result.push(full);
    }
  }
  return result;
}

function main() {
  const files = collectBackendFiles(backendSrc);
  const violations = [];
  for (const full of files) {
    const rel = relative(repoRoot, full).replaceAll('\\', '/');
    const source = readFileSync(full, 'utf8');
    violations.push(...inspectRawSqlSource(source, rel));
  }
  if (violations.length > 0) {
    console.error(`Raw SQL guard failed (${violations.length} violation(s)):`);
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    }
    process.exit(1);
  }
  console.log(`Raw SQL guard passed (${files.length} backend runtime files).`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  main();
}
