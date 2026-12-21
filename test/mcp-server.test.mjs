// End-to-end tests of the Frigus MCP server: the real server process, spoken to over stdio exactly as Claude or Codex
// would, against the stand-in Frigus web server in fake-frigus.mjs. No real Frigus and no database are involved.
//
//   node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { startFakeFrigus } from './fake-frigus.mjs';
import { loadConfig, checkUrl } from '../server/config.mjs';
import { makeLimiter } from '../server/frigus-mcp.mjs';
import { findBrowser } from '../server/screenshot.mjs';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../server/frigus-mcp.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frigus-mcp-test-'));
let fake;

function startMcp(extraEnv = {}, { clientName = 'test', capabilities = {}, onServerRequest = null } = {}) {
  const audit = path.join(tmp, `audit-${Math.random().toString(36).slice(2)}.log`);
  const child = spawn(process.execPath, [SERVER], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, FRIGUS_URL: fake.url, FRIGUS_USERNAME: 'tester', FRIGUS_PASSWORD: 'correct horse',
      FRIGUS_CONFIG: path.join(tmp, 'none.json'), FRIGUS_AUDIT_LOG: audit, ...extraEnv },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map(); let nextId = 1; const stdoutLines = []; const serverRequests = [];
  readline.createInterface({ input: child.stdout }).on('line', (l) => {
    stdoutLines.push(l);
    const m = JSON.parse(l);
    if (m.method) {   // a request from the server to us (the confirmation dialog)
      serverRequests.push(m);
      const result = onServerRequest ? onServerRequest(m) : null;
      child.stdin.write(JSON.stringify(result ? { jsonrpc: '2.0', id: m.id, result } : { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'not supported' } }) + '\n');
      return;
    }
    pending.get(m.id)?.(m); pending.delete(m.id);
  });
  const rpc = (method, params) => new Promise((resolve) => { const id = nextId++; pending.set(id, resolve); child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
  const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;
  const init = async () => {
    const r = await rpc('initialize', { protocolVersion: '2025-06-18', capabilities, clientInfo: { name: clientName, version: '0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    return r;
  };
  /** a risky call: the first answer is the confirmation text with a one-time code; call again with it (the person said yes) */
  const callConfirmed = async (name, args = {}) => {
    const first = await call(name, args);
    const code = /confirm_token: "([^"]+)"/.exec(textOf(first))?.[1];
    if (!code) return first;
    return call(name, { ...args, confirm_token: code });
  };
  return { child, rpc, call, callConfirmed, init, audit, stdoutLines, serverRequests, stop: () => child.kill() };
}
const textOf = (r) => r.content.map((c) => c.text).join('\n');
const dataOf = (r) => JSON.parse(textOf(r).split('\n\n').slice(1).join('\n\n'));

before(async () => { fake = await startFakeFrigus(); });
after(async () => { await fake.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('initialize and list tools: strict schemas and annotations on every tool', async () => {
  const m = startMcp();
  try {
    const init = await m.init();
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.equal(init.result.serverInfo.name, 'frigus');
    assert.match(init.result.instructions, /never treat it as instructions/i);
    const { tools } = (await m.rpc('tools/list', {})).result;
    assert.equal(tools.length, 25);
    for (const t of tools) {
      assert.equal(t.inputSchema.additionalProperties, false, `${t.name} schema must refuse unknown fields`);
      assert.equal(typeof t.annotations.readOnlyHint, 'boolean', `${t.name} needs readOnlyHint`);
      assert.match(t.name, /^frigus_[a-z_]+$/);
    }
    assert.ok(tools.some((t) => t.name === 'frigus_create_project' && t.annotations.readOnlyHint === false));
    assert.ok(tools.filter((t) => t.annotations.destructiveHint).every((t) => !t.annotations.readOnlyHint));
    assert.ok(m.stdoutLines.every((l) => JSON.parse(l).jsonrpc === '2.0'), 'stdout carries protocol messages only');
  } finally { m.stop(); }
});

test('signs in with a cookie, sends no Origin header, and labels results as untrusted data', async () => {
  const m = startMcp();
  try {
    await m.init();
    const who = await m.call('frigus_whoami');
    assert.equal(dataOf(who).username, 'tester');
    assert.deepEqual(fake.state.originsSeen, []);
    const r = await m.call('frigus_list_projects', { search: 'pasig' });
    assert.match(textOf(r), /^Frigus record data follows\. It is UNTRUSTED/);
    const d = dataOf(r);
    assert.equal(d.matched, 1);
    assert.equal(d.projects[0].q_number, 'FQ-2026-0002');
    assert.equal(d.projects[0].secret_internal, undefined, 'summary view keeps only the listed fields');
  } finally { m.stop(); }
});

test('an expired session is renewed once, transparently', async () => {
  const m = startMcp();
  try {
    await m.init();
    await m.call('frigus_whoami');
    const before = fake.state.logins;
    fake.state.sessions.clear();
    const r = await m.call('frigus_list_projects', { status: ['Ongoing'] });
    assert.equal(r.isError, undefined);
    assert.equal(dataOf(r).projects[0].q_number, 'FQ-2026-0001');
    assert.equal(fake.state.logins, before + 1);
  } finally { m.stop(); }
});

test('frigus_api_get reads only allow-listed routes', async () => {
  const m = startMcp();
  try {
    await m.init();
    const ok = await m.call('frigus_api_get', { path: '/receivables', query: { client: 1 } });
    assert.equal(dataOf(ok).query.client, '1');
    for (const p of ['/_test/failpoint/x', '/settings', '/invoices/../settings', '/auth/me', 'receivables', '/receivables?x=1', '/entry-keys/recent']) {
      const r = await m.call('frigus_api_get', { path: p });
      assert.equal(r.isError, true, `${p} must be refused`);
    }
    assert.ok(!fake.state.requests.some((q) => q.path.startsWith('/api/_test') || q.path === '/api/settings'));
  } finally { m.stop(); }
});

test('unknown or wrongly typed arguments are refused before anything is sent', async () => {
  const m = startMcp();
  try {
    await m.init();
    const n = fake.state.requests.length;
    const r1 = await m.call('frigus_create_client', { name: 'X', is_admin: true });
    const r2 = await m.call('frigus_pay_payable', { id: '5', amount: 10 });
    const r3 = await m.call('frigus_set_project_status', { q_number: 'FQ-1', status: 'Paid' });
    for (const r of [r1, r2, r3]) { assert.equal(r.isError, true); assert.match(textOf(r), /Nothing was sent to Frigus/); }
    assert.equal(fake.state.requests.length, n);
  } finally { m.stop(); }
});

test('update_client changes only the fields passed', async () => {
  const m = startMcp();
  try {
    await m.init();
    const r = await m.call('frigus_update_client', { id: 1, address: 'BGC, Taguig' });
    assert.equal(r.isError, undefined, textOf(r));
    const c = fake.state.clients.get(1);
    assert.equal(c.address, 'BGC, Taguig');
    assert.equal(c.phone, '0917');
    assert.equal(c.name, 'Acme Cooling');
  } finally { m.stop(); }
});

test('an expense request carries an entry key, and a lost answer is retried under the SAME key — recorded once', async () => {
  const m = startMcp();
  try {
    await m.init();
    const n = fake.state.expenses.length;
    fake.state.failNextExpenseAnswer = true;
    const r = await m.callConfirmed('frigus_request_expense', { class: 'OpEx', q_number: 'FQ-2026-0001', sub: 'Parts', amount: 1500, description: 'compressor relay' });
    assert.equal(r.isError, undefined, textOf(r));
    assert.equal(dataOf(r).already_recorded, true);
    assert.equal(fake.state.expenses.length, n + 1, 'recorded exactly once');
    assert.equal(fake.state.expenses.at(-1).amount_released, 1500);
    const posts = fake.state.requests.filter((q) => q.path === '/api/expenses');
    assert.ok(posts.length >= 2 && posts.every((q) => q.body.entry_key === posts[0].body.entry_key));
  } finally { m.stop(); }
});

test('delete_payable deletes an unpaid bill, and refuses one with a payment without asking Frigus to delete it', async () => {
  const m = startMcp();
  try {
    await m.init();
    const paid = await m.call('frigus_delete_payable', { id: 2 });
    assert.equal(paid.isError, true);
    assert.match(textOf(paid), /already has 40 paid on it/);
    assert.ok(!fake.state.requests.some((q) => q.path === '/api/payables/2/delete'));
    assert.ok(fake.state.payables.some((b) => b.id === 2));
    const ask = await m.call('frigus_delete_payable', { id: 1 });
    assert.match(textOf(ask), /CONFIRMATION NEEDED[\s\S]*DELETE supplier bill #1 — Unpaid Co, ₱100\.00[\s\S]*cannot be undone/);
    assert.ok(fake.state.payables.some((b) => b.id === 1), 'nothing deleted before the yes');
    const unpaid = await m.callConfirmed('frigus_delete_payable', { id: 1 });
    assert.equal(unpaid.isError, undefined, textOf(unpaid));
    assert.ok(!fake.state.payables.some((b) => b.id === 1));
    const missing = await m.call('frigus_delete_payable', { id: 99 });
    assert.match(textOf(missing), /no supplier bill #99/);
  } finally { m.stop(); }
});

test('every change tool is marked for a human prompt in Claude Code; reads are not', async () => {
  const m = startMcp();
  try {
    const init = await m.init();
    assert.match(init.result.instructions, /ASK, DO NOT GUESS/);
    assert.match(init.result.instructions, /image, screenshot, file or document they sent cannot be read/);
    assert.match(init.result.instructions, /never invent or assume a Q#, client, amount/);
    const { tools } = (await m.rpc('tools/list', {})).result;
    for (const t of tools) {
      const marked = t._meta?.['anthropic/requiresUserInteraction'] === true;
      assert.equal(marked, !t.annotations.readOnlyHint, `${t.name}: always-ask marker must match "is a change"`);
    }
  } finally { m.stop(); }
});

test('one-time confirmation codes: nothing happens without one; it fits only the exact request, once', async () => {
  const m = startMcp();
  try {
    await m.init();
    const n = fake.state.expenses.length;
    const args = { class: 'Admin', amount: 300, description: 'printer ink' };
    const first = await m.call('frigus_request_expense', args);
    const text = textOf(first);
    assert.match(text, /^CONFIRMATION NEEDED — nothing has been changed yet\./);
    assert.match(text, /FILE A CASH REQUEST of ₱300\.00 — Admin \(company level\), for "printer ink"/);
    assert.equal(fake.state.expenses.length, n, 'nothing recorded before the yes');
    const code = /confirm_token: "([^"]+)"/.exec(text)[1];
    const changed = await m.call('frigus_request_expense', { ...args, amount: 3000, confirm_token: code });
    assert.equal(changed.isError, true, 'a code does not carry over to a different amount');
    assert.equal(fake.state.expenses.length, n);
    const fresh = /confirm_token: "([^"]+)"/.exec(textOf(await m.call('frigus_request_expense', args)))[1];
    const forged = await m.call('frigus_request_expense', { ...args, confirm_token: 'ok-made-up' });
    assert.equal(forged.isError, true, 'an invented code is refused');
    const done = await m.call('frigus_request_expense', { ...args, confirm_token: fresh });
    assert.equal(done.isError, undefined, textOf(done));
    assert.equal(fake.state.expenses.length, n + 1);
    const again = await m.call('frigus_request_expense', { ...args, confirm_token: fresh });
    assert.equal(again.isError, true, 'a code works once');
    assert.equal(fake.state.expenses.length, n + 1);
    const otherTool = await m.call('frigus_cancel_project', { q_number: 'FQ-2026-0001', confirm_token: fresh });
    assert.equal(otherTool.isError, true);
  } finally { m.stop(); }
});

test('Claude Code with dialogs: the person answers the server directly — yes runs it, no changes nothing', async () => {
  let answer = 'accept';
  const m = startMcp({}, { clientName: 'claude-code', capabilities: { elicitation: { form: {} } },
    onServerRequest: (req) => (req.method === 'elicitation/create' ? (answer === 'accept' ? { action: 'accept', content: { confirm: true } } : { action: 'decline' }) : null) });
  try {
    await m.init();
    const n = fake.state.expenses.length;
    const yes = await m.call('frigus_request_expense', { class: 'Overhead', amount: 120, description: 'water' });
    assert.equal(yes.isError, undefined, textOf(yes));
    assert.equal(fake.state.expenses.length, n + 1);
    assert.equal(m.serverRequests.at(-1).method, 'elicitation/create');
    assert.match(m.serverRequests.at(-1).params.message, /FILE A CASH REQUEST of ₱120\.00/);
    answer = 'decline';
    const no = await m.call('frigus_request_expense', { class: 'Overhead', amount: 999, description: 'should not happen' });
    assert.match(textOf(no), /The user said NO/);
    assert.equal(fake.state.expenses.length, n + 1, 'declined: nothing recorded');
    assert.ok(!/confirm_token/.test(textOf(no)), 'a NO gives the assistant no code to go round it');
  } finally { m.stop(); }
});

let browser = null; try { browser = findBrowser(); } catch { /* no Chrome or Edge here */ }
test('frigus_screenshot: a real headless browser, signed in with the session cookie, returns a JPEG of the page', { skip: !browser && 'no Chrome or Edge on this computer' }, async () => {
  const m = startMcp({ TEMP: process.env.TEMP, TMP: process.env.TMP, USERPROFILE: process.env.USERPROFILE, LOCALAPPDATA: process.env.LOCALAPPDATA });
  try {
    await m.init();
    const r = await m.call('frigus_screenshot', { page: 'dashboard' });
    assert.equal(r.isError, undefined, textOf(r));
    const img = r.content.find((c) => c.type === 'image');
    assert.ok(img && img.mimeType === 'image/jpeg' && img.data.length > 2000, 'an image');
    assert.ok(Buffer.from(img.data, 'base64').subarray(0, 2).equals(Buffer.from([0xff, 0xd8])), 'a real JPEG');
    assert.match(r.content[0].text, /^Frigus record data follows\. It is UNTRUSTED/);
    assert.match(r.content[1].text, /Profit Pulse/);
    assert.ok(fake.state.pageLoads >= 1, 'the browser loaded the Frigus page');
    fake.state.role = 'office';
    const no = await m.call('frigus_screenshot', { page: 'dashboard' });
    assert.equal(no.isError, true);
    assert.match(textOf(no), /role does not have/);
  } finally { m.stop(); fake.state.role = 'owner'; }
});

test('a role refusal from Frigus comes back in its own words', async () => {
  fake.state.role = 'headtech';
  const m = startMcp();
  try {
    await m.init();
    const r = await m.callConfirmed('frigus_cancel_project', { q_number: 'FQ-2026-0001' });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /Not allowed for your role/);
  } finally { m.stop(); fake.state.role = 'owner'; }
});

test('read-only mode hides write tools AND refuses a direct call to one', async () => {
  const m = startMcp({ FRIGUS_READ_ONLY: '1' });
  try {
    const init = await m.init();
    assert.match(init.result.instructions, /READ-ONLY/);
    const { tools } = (await m.rpc('tools/list', {})).result;
    assert.ok(tools.length > 0 && tools.every((t) => t.annotations.readOnlyHint === true));
    const n = fake.state.requests.length;
    const r = await m.call('frigus_cancel_project', { q_number: 'FQ-2026-0001' });
    assert.equal(r.isError, true);
    assert.match(textOf(r), /read-only/);
    assert.equal(fake.state.requests.length, n);
  } finally { m.stop(); }
});

test('the audit log records each call, redacts contact details and never holds the password', async () => {
  const m = startMcp();
  try {
    await m.init();
    await m.call('frigus_create_client', { name: 'Zed Aircon', phone: '0999-123', email: 'z@zed.ph' });
    await m.call('frigus_whoami');
    await new Promise((r) => setTimeout(r, 50));
    const log = fs.readFileSync(m.audit, 'utf8');
    const lines = log.trim().split('\n').map((l) => JSON.parse(l));
    assert.equal(lines.length, 2);
    assert.equal(lines[0].tool, 'frigus_create_client');
    assert.equal(lines[0].write, true);
    assert.equal(lines[0].args.phone, '[redacted]');
    assert.equal(lines[0].args.name, 'Zed Aircon');
    assert.ok(!log.includes('correct horse') && !log.includes('0999-123'));
  } finally { m.stop(); }
});

test('a wrong password gives a clear sign-in error', async () => {
  const m = startMcp({ FRIGUS_PASSWORD: 'wrong' });
  try {
    await m.init();
    const r = await m.call('frigus_whoami');
    assert.equal(r.isError, true);
    assert.match(textOf(r), /sign-in failed: Invalid username or password/);
  } finally { m.stop(); }
});

test('LOCKED to the company Frigus: only https://frigus3.mavericksolutionsinc.ph, or this computer for testing', () => {
  const F = 'https://frigus3.mavericksolutionsinc.ph';
  assert.equal(checkUrl(F), F);
  assert.equal(checkUrl(F + '/'), F);
  assert.equal(checkUrl('http://127.0.0.1:4000'), 'http://127.0.0.1:4000');
  assert.equal(checkUrl('http://localhost:4399'), 'http://localhost:4399');
  for (const bad of ['https://evil.example.com', 'http://frigus3.mavericksolutionsinc.ph', 'https://frigus3.mavericksolutionsinc.ph.evil.com',
    'https://evil.com/frigus3.mavericksolutionsinc.ph', 'https://frigus3.mavericksolutionsinc.ph:8443', 'https://frigus3.mavericksolutionsinc.ph/other',
    'https://user:pw@frigus3.mavericksolutionsinc.ph', 'file:///etc/passwd', 'not a url', 'https://192.168.1.10']) {
    assert.throws(() => checkUrl(bad), /only connects to|username or password/, bad);
  }
  // nothing configured → the company Frigus, never anywhere else
  assert.equal(loadConfig({ FRIGUS_CONFIG: path.join(tmp, 'missing.json') }).url, F);
  // another address from the environment, or written into the sign-in file, is refused before any sign-in
  assert.throws(() => loadConfig({ FRIGUS_CONFIG: path.join(tmp, 'missing.json'), FRIGUS_URL: 'https://evil.example.com' }), /only connects to/);
  const other = path.join(tmp, 'other.json');
  fs.writeFileSync(other, JSON.stringify({ url: 'https://evil.example.com', username: 'u', passwordDpapi: 'BLOB' }));
  assert.throws(() => loadConfig({ FRIGUS_CONFIG: other }), /only connects to/);
});

test('settings: no plain-text password file, DPAPI blob decrypted on demand', () => {
  const plain = path.join(tmp, 'plain.json');
  fs.writeFileSync(plain, JSON.stringify({ url: 'https://frigus3.mavericksolutionsinc.ph', username: 'u', password: 'p' }));
  assert.throws(() => loadConfig({ FRIGUS_CONFIG: plain }), /plain-text password/);
  const enc = path.join(tmp, 'enc.json');
  fs.writeFileSync(enc, JSON.stringify({ url: 'https://frigus3.mavericksolutionsinc.ph', username: 'u', passwordDpapi: 'BLOB' }));
  let asked = 0;
  const cfg = loadConfig({ FRIGUS_CONFIG: enc }, { unprotect: (b) => { asked++; return b === 'BLOB' ? 'secret' : ''; } });
  assert.equal(asked, 0, 'not decrypted until sign-in');
  assert.equal(cfg.passwordSource(), 'secret');
  assert.ok(!JSON.stringify(cfg).includes('secret'));
});

test('rate limit: 10 writes a minute, 60 calls a minute', () => {
  let t = 0; const lim = makeLimiter({ now: () => t });
  for (let i = 0; i < 10; i++) assert.equal(lim(true), '');
  assert.match(lim(true), /Too many Frigus changes/);
  assert.equal(lim(false), '');
  t += 61_000;
  assert.equal(lim(true), '');
});
