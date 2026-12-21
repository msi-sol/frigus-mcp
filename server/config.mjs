// Frigus MCP · where the connection settings come from, and the rules they must meet.
//
// 1. Environment variables (win over the file): FRIGUS_URL, FRIGUS_USERNAME, FRIGUS_PASSWORD, FRIGUS_READ_ONLY.
// 2. The settings file written by `node scripts/setup.mjs`: ~/.frigus/mcp-config.json, or the path in FRIGUS_CONFIG.
//    On Windows the password in it is encrypted with DPAPI for the current Windows user (`passwordDpapi`): the file
//    alone is useless on another account or machine. The plain password is never written to disk.
//
// A blank environment variable counts as unset, so a client that passes "${FRIGUS_URL:-}" through still falls back
// to the file.
//
// SECURITY · this module reads ONLY the FRIGUS_* variables above. It never reads the Frigus server's database settings
// or its environment file: the MCP server has no way to reach the database, only the signed-in web API
// (test/no-database.test.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// LOCKED TO THE COMPANY'S FRIGUS (owner decision, 2026-12-21). The plugin connects to this one server and nowhere else;
// the only exception is a copy running on this computer (localhost / 127.0.0.1), for development and testing.
export const FRIGUS_ORIGIN = 'https://frigus3.mavericksolutionsinc.ph';
export const DEFAULT_URL = FRIGUS_ORIGIN;

export function configPath(env = process.env) {
  const p = String(env.FRIGUS_CONFIG || '').trim();
  return (p && !/^\$\{[^}]*\}$/.test(p)) ? p : path.join(os.homedir(), '.frigus', 'mcp-config.json');
}

export function readConfigFile(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch (e) {
    if (e.code === 'ENOENT') return {};
    throw new Error(`Could not read the Frigus MCP settings file ${file}: ${e.message}`);
  }
}

// ── Windows DPAPI through PowerShell's SecureString (CurrentUser scope). The secret travels on stdin, never argv. ──
const PS = ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';"];
export function dpapiProtect(plain) {
  if (process.platform !== 'win32') throw new Error('Encrypted password storage is only available on Windows. Use the FRIGUS_PASSWORD environment variable instead.');
  return execFileSync('powershell.exe', [...PS, '$s=[Console]::In.ReadToEnd(); ConvertTo-SecureString $s -AsPlainText -Force | ConvertFrom-SecureString'],
    { input: plain, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
export function dpapiUnprotect(blob) {
  if (process.platform !== 'win32') throw new Error('This settings file holds a Windows-encrypted password; it can only be read on the Windows account that wrote it.');
  try {
    return execFileSync('powershell.exe', [...PS,
      '$b=[Console]::In.ReadToEnd().Trim(); $ss=ConvertTo-SecureString $b; $p=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($ss); try { [Console]::Out.Write([Runtime.InteropServices.Marshal]::PtrToStringBSTR($p)) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($p) }'],
    { input: blob, encoding: 'utf8', windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch {
    throw new Error('The saved Frigus password could not be decrypted on this Windows account. Run `node scripts/setup.mjs` again.');
  }
}

/** Only the company's Frigus (https) or a copy on this computer. Anything else is refused, so a sign-in can never be sent
 *  to another server — not by a typo, a changed setting or an edited sign-in file. */
export function checkUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`"${url}" is not a valid address. This plugin only connects to ${FRIGUS_ORIGIN}.`); }
  if (u.username || u.password) throw new Error('Do not put a username or password inside the Frigus address.');
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(u.hostname) || u.hostname.endsWith('.localhost');
  if (loopback && ['http:', 'https:'].includes(u.protocol)) return u.origin + u.pathname.replace(/\/+$/, '');   // local testing only
  if (u.origin === FRIGUS_ORIGIN && /^\/?$/.test(u.pathname)) return FRIGUS_ORIGIN;
  throw new Error(`This Frigus plugin only connects to ${FRIGUS_ORIGIN} (or a copy on this computer, for testing). "${u.origin}" is not allowed.`);
}

const truthy = (v) => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
// A value an app passed through unexpanded (e.g. the literal text "${FRIGUS_URL:-}") counts as not set.
const unset = (v) => v === undefined || v === null || v === '' || (typeof v === 'string' && /^\$\{[^}]*\}$/.test(v));
const pick = (...vals) => vals.map((v) => (typeof v === 'string' ? v.trim() : v)).find((v) => !unset(v));

export function loadConfig(env = process.env, { unprotect = dpapiUnprotect } = {}) {
  const file = configPath(env);
  const f = readConfigFile(file);
  if (f.password) throw new Error(`${file} holds a plain-text password. Delete the file and run \`node scripts/setup.mjs\`, which stores it encrypted.`);
  const readOnlyEnv = unset(String(env.FRIGUS_READ_ONLY ?? '').trim()) ? '' : String(env.FRIGUS_READ_ONLY).trim();
  const envPassword = pick(env.FRIGUS_PASSWORD);
  return {
    url: checkUrl(pick(env.FRIGUS_URL, f.url, DEFAULT_URL)),
    username: pick(env.FRIGUS_USERNAME, f.username, ''),
    // decrypted only when needed, i.e. at sign-in — not kept in a settings object that might be logged
    passwordSource: envPassword ? () => envPassword : (f.passwordDpapi ? () => unprotect(f.passwordDpapi) : () => ''),
    readOnly: readOnlyEnv ? truthy(readOnlyEnv) : truthy(f.readOnly),
    file,
  };
}
