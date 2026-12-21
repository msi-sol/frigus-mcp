#!/usr/bin/env node
// Frigus MCP · one-time sign-in setup.
//
//   node scripts/setup.mjs            ask for the Frigus address, username and password, test them, save them
//   node scripts/setup.mjs --check    test the saved settings (signs in and shows who you are)
//   node scripts/setup.mjs --forget   delete the saved settings
//
// The password is typed hidden, tested by signing in, and saved ENCRYPTED for this Windows user (DPAPI) in
// ~/.frigus/mcp-config.json. It is never printed, never put on a command line and never saved as plain text.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { configPath, readConfigFile, dpapiProtect, checkUrl, loadConfig } from '../server/config.mjs';
import { FrigusClient } from '../server/frigus-client.mjs';

// The company's Frigus, suggested at the first sign-in (Enter accepts it). Any other address can be typed instead.
const COMPANY_URL = 'https://frigus3.mavericksolutionsinc.ph';
const file = configPath();
const arg = process.argv[2] || '';

function ask(question, { hidden = false, fallback = '' } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = (s) => { if (s.includes(question)) rl.output.write(s); else if (!/[\r\n]/.test(s)) rl.output.write('*'.repeat(s.length)); else rl.output.write(s); };
    }
    rl.question(question, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim() || fallback); });
  });
}

async function check() {
  const cfg = loadConfig();
  const c = new FrigusClient({ url: cfg.url, username: cfg.username, passwordSource: cfg.passwordSource });
  const me = await c.me();
  console.log(`OK · signed in to ${cfg.url} as ${me.username} (${me.name || ''}) · role ${me.role}${cfg.readOnly ? ' · read-only' : ''}`);
  if (me.must_change) { console.log('BUT this account is on a temporary password: Frigus answers no data until you sign in once in the browser and change it.'); process.exitCode = 3; }
}

try {
  if (arg === '--check') { await check(); process.exit(0); }
  if (arg === '--forget') { fs.rmSync(file, { force: true }); console.log(`Removed ${file}`); process.exit(0); }

  const old = readConfigFile(file);
  console.log('Frigus MCP setup — your Frigus sign-in, saved encrypted for this Windows user.\n');
  console.log('Tip: use a Frigus account with the smallest role that does the job (e.g. office for project work).\n');
  // The one-line installer (install.ps1) suggests the company's Frigus address through FRIGUS_SETUP_URL.
  const suggested = old.url || String(process.env.FRIGUS_SETUP_URL || '').trim() || COMPANY_URL;
  const url = checkUrl(await ask(`Frigus address [${suggested}]: `, { fallback: suggested }));
  const username = (await ask(`Username${old.username ? ` [${old.username}]` : ''}: `, { fallback: old.username || '' })).toLowerCase();
  if (!username) throw new Error('A username is required.');
  const password = await ask('Password (hidden): ', { hidden: true });
  if (!password) throw new Error('A password is required.');
  const ro = (await ask(`Read-only? Assistants can look but not change anything (y/N) [${old.readOnly ? 'y' : 'n'}]: `, { fallback: old.readOnly ? 'y' : 'n' })).toLowerCase().startsWith('y');

  process.stdout.write('Testing sign-in… ');
  const c = new FrigusClient({ url, username, passwordSource: () => password });
  const me = await c.me();
  console.log(`OK — ${me.name || me.username}, role ${me.role}.`);
  if (me.must_change) console.log('Note: this is a temporary password. Sign in once in the browser and change it, then run setup again — Frigus answers no data until then.');

  const saved = { url, username, passwordDpapi: dpapiProtect(password), readOnly: ro };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved, null, 2) + '\n', { mode: 0o600 });
  console.log(`\nSaved to ${file} (password encrypted).`);
  console.log('Restart Claude / Codex so the Frigus tools pick it up.');
} catch (e) {
  console.error(`\nSetup failed: ${e.message}`);
  process.exit(1);
}
