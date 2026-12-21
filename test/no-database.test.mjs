// SECURITY GUARD · the Frigus MCP server must never be able to reach the database.
//
// The owner's rule (2026-12-21): "make sure the original database is not reachable via MCP". The MCP server talks to
// Frigus only through the signed-in web API, where every role check and validation runs. This test fails the moment
// anything in this repository could open a database connection or learn database credentials:
//   · no database driver or ORM is imported or listed as a dependency (it has no dependencies at all);
//   · no code reads DB_* settings, the Frigus server's .env, or imports the Frigus server's own modules (web/db.js etc.);
//   · no SQL statement is written anywhere in it;
//   · no tool can address a test-only route or a raw-query route.
//
//   node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS, API_GET_ALLOWLIST } from '../server/tools.mjs';

const MCP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HERE = fileURLToPath(import.meta.url);

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return (e.name === 'node_modules' || e.name === '.git') ? [] : files(p);
    return /\.(mjs|cjs|js|json|ts)$/.test(e.name) ? [p] : [];
  });
}
// This guard file names the forbidden things in order to look for them, so it is the one file not scanned for them.
const code = files(MCP).filter((f) => f !== HERE).map((f) => ({ f: path.relative(MCP, f), s: fs.readFileSync(f, 'utf8') }));

const DRIVERS = ['mysql', 'mysql2', 'mariadb', 'pg', 'postgres', 'sqlite', 'sqlite3', 'better-sqlite3', 'knex', 'sequelize', 'typeorm', 'prisma', '@prisma/client', 'mssql', 'tedious', 'oracledb', 'mongodb', 'mongoose', 'redis', 'drizzle-orm'];

test('this repository has no dependencies at all — so no database driver can arrive through one', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(MCP, 'package.json'), 'utf8'));
  for (const k of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies']) {
    assert.deepEqual(Object.keys(pkg[k] || {}), [], `package.json ${k} must stay empty`);
  }
  assert.ok(!fs.existsSync(path.join(MCP, 'node_modules')), 'no node_modules folder in this repository');
});

test('no file imports a database driver, the Frigus server code, or a process/network escape', () => {
  const importRe = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]([^'"]+)['"]/g;
  for (const { f, s } of code) {
    for (const [, spec] of s.matchAll(importRe)) {
      const bare = spec.replace(/^node:/, '');
      assert.ok(!DRIVERS.includes(bare) && !DRIVERS.some((d) => bare.startsWith(d + '/')), `${f} imports database driver "${spec}"`);
      assert.ok(!/(^|\/)web\//.test(spec) && !/\.\.\/\.\.\//.test(spec), `${f} imports Frigus server code "${spec}"`);
      assert.ok(!['net', 'tls', 'dgram', 'http2', 'worker_threads', 'vm'].includes(bare), `${f} imports "${spec}" — the MCP server needs none of these`);
    }
  }
});

test('no file reads database settings or the Frigus server .env', () => {
  // The test launcher passes PATH through to the server it starts; the shipped code (server/, scripts/) may read FRIGUS_* only.
  for (const { f, s } of code) {
    assert.ok(!/\bDB_[A-Z_]+/.test(s), `${f} mentions a DB_* setting`);
    assert.ok(!/dotenv|['"`][^'"`]*\.env['"`]|web[\\/]\.env/.test(s), `${f} reads a .env file`);
  }
  for (const { f, s } of code.filter((x) => !x.f.startsWith('test'))) {
    assert.ok(!/\bDB_[A-Z_]+/.test(s), `${f} mentions a DB_* setting`);
    assert.ok(!/process\.env\[/.test(s), `${f} reads process.env by computed name`);
    for (const [, name] of s.matchAll(/process\.env\.([A-Za-z_][A-Za-z0-9_]*)/g)) assert.match(name, /^FRIGUS_/, `${f} reads process.env.${name}`);
    for (const [, name] of s.matchAll(/\benv\.([A-Z_][A-Z0-9_]*)/g)) assert.match(name, /^FRIGUS_/, `${f} reads env.${name}`);
    assert.ok(!/dotenv|['"`][^'"`]*\.env['"`]|web[\\/]\.env/.test(s), `${f} reads a .env file`);
  }
});

test('no SQL is written anywhere in this repository', () => {
  const sql = /\b(SELECT\s+[\w*,.\s()]+\s+FROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|DROP\s+(TABLE|DATABASE)|CREATE\s+(TABLE|DATABASE)|ALTER\s+TABLE|TRUNCATE\s+TABLE|\bUSE\s+frigus\b)/i;
  for (const { f, s } of code) assert.ok(!sql.test(s), `${f} contains SQL`);
});

test('no tool can reach a test-only, auth, settings or raw-query route', () => {
  const src = fs.readFileSync(path.join(MCP, 'server', 'tools.mjs'), 'utf8');
  assert.ok(!/['"`]\/(_test|__test)/.test(src), 'a tool addresses a test-only route');
  for (const r of API_GET_ALLOWLIST) assert.ok(!/(_test|auth|settings|sql|query|db)/i.test(r.label), `allow-listed route ${r.label}`);
  for (const t of TOOLS) assert.ok(!/sql|query_db|database/i.test(t.name), `tool ${t.name}`);
});

test('every request goes through the signed-in /api client — no other address is ever built', () => {
  const client = fs.readFileSync(path.join(MCP, 'server', 'frigus-client.mjs'), 'utf8');
  assert.match(client, /this\.raw\(method, '\/api' \+ path/);
  for (const { f, s } of code) {
    if (f.endsWith(path.join('server', 'frigus-client.mjs')) || f.startsWith('test')) continue;
    assert.ok(!/\bfetch\s*\(/.test(s), `${f} calls fetch directly instead of the Frigus client`);
  }
});
