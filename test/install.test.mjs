// The installer (scripts/install.mjs) on a throwaway home folder: it adds Frigus with the safety settings, keeps every
// other server and rule, gives the same result when run twice, writes nothing on --dry-run, and --uninstall removes
// only Frigus.
//
//   node --test test/
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const INSTALL = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../scripts/install.mjs');
let home;
const run = (...flags) => execFileSync(process.execPath, [INSTALL, ...flags], { env: { ...process.env, FRIGUS_INSTALL_HOME: home }, encoding: 'utf8' });
const read = (rel) => fs.readFileSync(path.join(home, rel), 'utf8');

const CODEX_BEFORE = `model = "some-model"

[mcp_servers.other_a]
command = "a"

[mcp_servers.frigus]
command = 'old'
args = ['old.mjs']

[mcp_servers.frigus.env]
FRIGUS_CONFIG = 'old.json'

[mcp_servers.other_b]
command = "b"

[projects.'c:\\work']
trust_level = "trusted"
`;

before(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'frigus-install-'));
  fs.mkdirSync(path.join(home, '.claude'));
  fs.mkdirSync(path.join(home, '.codex'));
  fs.writeFileSync(path.join(home, '.claude.json'), JSON.stringify({ numStartups: 3, mcpServers: { other: { command: 'x' } } }));
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'm', permissions: { ask: ['Bash(rm:*)'], allow: ['Read'] } }));
  fs.writeFileSync(path.join(home, '.codex', 'config.toml'), CODEX_BEFORE.replace(/\n/g, '\r\n'));
});
after(() => fs.rmSync(home, { recursive: true, force: true }));

test('--dry-run writes nothing', () => {
  const snap = [read('.claude.json'), read('.claude/settings.json'), read('.codex/config.toml')];
  const out = run('--dry-run');
  assert.match(out, /dry run/);
  assert.deepEqual([read('.claude.json'), read('.claude/settings.json'), read('.codex/config.toml')], snap);
  assert.ok(!fs.readdirSync(home).some((f) => f.includes('.bak-')));
});

test('install: Frigus added with its safety settings; everything else kept', () => {
  const out = run();
  assert.match(out, /Claude Code: Frigus added/);
  assert.match(out, /Codex: Frigus added/);
  assert.match(out, /type your password there \(never in a chat\)/);
  const cfg = JSON.parse(read('.claude.json'));
  assert.equal(cfg.numStartups, 3);
  assert.deepEqual(cfg.mcpServers.other, { command: 'x' });
  assert.equal(cfg.mcpServers.frigus.command, process.execPath);
  assert.match(cfg.mcpServers.frigus.args[0], /frigus-mcp\.mjs$/);
  assert.ok(fs.existsSync(cfg.mcpServers.frigus.args[0]));
  const set = JSON.parse(read('.claude/settings.json'));
  assert.deepEqual(set.permissions.allow, ['Read']);
  assert.ok(set.permissions.ask.includes('Bash(rm:*)'));
  assert.equal(set.permissions.ask.filter((r) => r.startsWith('mcp__frigus__')).length, 12);
  const toml = read('.codex/config.toml');
  for (const keep of ['model = "some-model"', '[mcp_servers.other_a]', '[mcp_servers.other_b]', "[projects.'c:\\work']", 'trust_level = "trusted"']) assert.ok(toml.includes(keep), keep);
  assert.ok(!toml.includes("'old.mjs'"), 'the old Frigus entry is replaced');
  assert.equal((toml.match(/^\[mcp_servers\.frigus\]$/gm) || []).length, 1);
  assert.match(toml, /default_tools_approval_mode = "writes"/);
  assert.equal((toml.match(/approval_mode = "prompt"/g) || []).length, 12);
  assert.ok(fs.readdirSync(path.join(home, '.codex')).some((f) => f.startsWith('config.toml.bak-')), 'backed up first');
});

test('running it again gives the same files (no duplicates)', () => {
  const once = [read('.claude.json'), read('.claude/settings.json'), read('.codex/config.toml')];
  run();
  assert.deepEqual([read('.claude.json'), read('.claude/settings.json'), read('.codex/config.toml')], once);
});

test('--uninstall removes only Frigus', () => {
  run('--uninstall');
  const cfg = JSON.parse(read('.claude.json'));
  assert.equal(cfg.mcpServers.frigus, undefined);
  assert.deepEqual(cfg.mcpServers.other, { command: 'x' });
  const set = JSON.parse(read('.claude/settings.json'));
  assert.deepEqual(set.permissions.ask, ['Bash(rm:*)']);
  const toml = read('.codex/config.toml');
  assert.ok(!/frigus/.test(toml));
  for (const keep of ['[mcp_servers.other_a]', '[mcp_servers.other_b]', 'trust_level = "trusted"']) assert.ok(toml.includes(keep), keep);
});

test('an app that is not installed is skipped, not created', () => {
  const bare = fs.mkdtempSync(path.join(os.tmpdir(), 'frigus-install-bare-'));
  try {
    const out = execFileSync(process.execPath, [INSTALL], { env: { ...process.env, FRIGUS_INSTALL_HOME: bare }, encoding: 'utf8' });
    assert.match(out, /Claude Code: not found/);
    assert.match(out, /Codex: not found/);
    assert.ok(!fs.existsSync(path.join(bare, '.codex')) && !fs.existsSync(path.join(bare, '.claude.json')));
  } finally { fs.rmSync(bare, { recursive: true, force: true }); }
});
