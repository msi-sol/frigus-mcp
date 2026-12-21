#!/usr/bin/env node
// Frigus MCP · connect it to Claude Code and Codex on this computer, with the safety settings.
//
//   node scripts/install.mjs              register in every app found (Claude Code, Codex)
//   node scripts/install.mjs --dry-run    show what would change, change nothing
//   node scripts/install.mjs --uninstall  remove Frigus from both apps
//
// What it writes, and nothing else:
//   · Claude Code  ~/.claude.json            mcpServers.frigus (this Node, this server, the settings file)
//                  ~/.claude/settings.json   permissions.ask for every Frigus change tool
//   · Codex        ~/.codex/config.toml      [mcp_servers.frigus] with default_tools_approval_mode = "writes"
//                                            and approval_mode = "prompt" on every change tool
// Each file is backed up first (<file>.bak-<time>). Running it again replaces only the Frigus entries; every other
// server, rule and setting is kept. It never touches the password — that is `node scripts/setup.mjs`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../server/tools.mjs';
import { configPath } from '../server/config.mjs';

const HOME = String(process.env.FRIGUS_INSTALL_HOME || '').trim() || os.homedir();   // FRIGUS_INSTALL_HOME: tests only
const args = new Set(process.argv.slice(2));
const DRY = args.has('--dry-run');
const UNINSTALL = args.has('--uninstall');
const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'frigus-mcp.mjs');
const NODE = process.execPath;
const SETTINGS_FILE = process.env.FRIGUS_INSTALL_HOME ? path.join(HOME, '.frigus', 'mcp-config.json') : configPath();
const WRITE_TOOLS = TOOLS.filter((t) => t.write).map((t) => t.name);
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '').replace('T', '-');
const said = [];
const say = (s) => { said.push(s); console.log(s); };

function save(file, text) {
  if (DRY) return;
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak-${stamp}`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
const readJson = (file) => {
  if (!fs.existsSync(file)) return {};
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
  try { return raw.trim() ? JSON.parse(raw) : {}; } catch (e) { throw new Error(`${file} is not valid JSON (${e.message}); not changed.`); }
};

// ── Claude Code ──
function claude() {
  const cfgFile = path.join(HOME, '.claude.json');
  const setFile = path.join(HOME, '.claude', 'settings.json');
  if (!fs.existsSync(cfgFile) && !fs.existsSync(path.join(HOME, '.claude'))) { say('Claude Code: not found on this computer — skipped.'); return; }
  const cfg = readJson(cfgFile);
  cfg.mcpServers = cfg.mcpServers || {};
  if (UNINSTALL) delete cfg.mcpServers.frigus;
  else cfg.mcpServers.frigus = { type: 'stdio', command: NODE, args: [SERVER], env: { FRIGUS_CONFIG: SETTINGS_FILE } };
  save(cfgFile, JSON.stringify(cfg, null, 2));
  const set = readJson(setFile);
  set.permissions = set.permissions || {};
  const ask = (set.permissions.ask || []).filter((r) => !String(r).startsWith('mcp__frigus__'));
  if (!UNINSTALL) ask.push(...WRITE_TOOLS.map((t) => `mcp__frigus__${t}`));
  set.permissions.ask = ask;
  save(setFile, JSON.stringify(set, null, 2) + '\n');
  say(UNINSTALL ? 'Claude Code: Frigus removed.' : `Claude Code: Frigus added, and it asks you before each of the ${WRITE_TOOLS.length} change tools.`);
}

// ── Codex ──
const tomlStr = (s) => `'${String(s).replace(/'/g, "''")}'`;   // TOML literal string (no escapes needed for Windows paths)
function codexBlock() {
  let b = `[mcp_servers.frigus]\ncommand = ${tomlStr(NODE)}\nargs = [${tomlStr(SERVER)}]\ndefault_tools_approval_mode = "writes"\n\n`
    + `[mcp_servers.frigus.env]\nFRIGUS_CONFIG = ${tomlStr(SETTINGS_FILE)}\n`;
  for (const t of WRITE_TOOLS) b += `\n[mcp_servers.frigus.tools.${t}]\napproval_mode = "prompt"\n`;
  return b;
}
function withoutFrigus(toml) {
  // remove [mcp_servers.frigus] and its sub-tables, up to the next table that is not Frigus's
  return toml.replace(/^\[mcp_servers\.frigus(?:\.[^\]]+)?\][\s\S]*?(?=^\[(?!mcp_servers\.frigus[\].])|(?![\s\S]))/gm, '');
}
function codex() {
  const dir = path.join(HOME, '.codex');
  const file = path.join(dir, 'config.toml');
  if (!fs.existsSync(dir)) { say('Codex: not found on this computer — skipped.'); return; }
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n') : '';
  let after = withoutFrigus(before).replace(/\n{3,}/g, '\n\n').trimEnd();
  if (!UNINSTALL) after = (after ? `${after}\n\n` : '') + codexBlock();
  save(file, after.endsWith('\n') ? after : `${after}\n`);
  say(UNINSTALL ? 'Codex: Frigus removed.' : 'Codex: Frigus added, and it asks you before every change tool.');
}

try {
  if (!UNINSTALL && !fs.existsSync(SERVER)) throw new Error(`The Frigus server is missing at ${SERVER}.`);
  if (DRY) console.log('(dry run — nothing is written)');
  claude();
  codex();
  if (!UNINSTALL && process.env.FRIGUS_FROM_INSTALLER !== '1') {   // the one-line installer runs the sign-in itself
    const signedIn = fs.existsSync(SETTINGS_FILE);
    console.log(signedIn
      ? `\nSign-in: already saved (${SETTINGS_FILE}). To change it: node "${path.join(path.dirname(SERVER), '..', 'scripts', 'setup.mjs')}"`
      : `\nNEXT: save your Frigus sign-in. Run this yourself and type your password there (never in a chat):\n  node "${path.join(path.dirname(SERVER), '..', 'scripts', 'setup.mjs')}"`);
    console.log('Then restart Claude Code / Codex (or start a new session).');
  }
} catch (e) {
  console.error(`Install failed: ${e.message}`);
  process.exit(1);
}
