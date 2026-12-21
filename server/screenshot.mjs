// Frigus MCP · a screenshot of a Frigus page, exactly as the signed-in user sees it on the website.
//
// HOW. It starts the Chrome or Edge already installed on this computer, HEADLESS (no window), with a fresh, empty,
// throw-away profile, and drives it over the browser's own DevTools protocol (a WebSocket; no package is installed).
// The browser gets ONE cookie: this connection's Frigus session, for the Frigus address only. It opens Frigus, clicks the
// page's menu item, waits for the page to finish loading, takes the picture, and closes. The profile folder is deleted.
//
// WHAT IT CANNOT DO. It only reads: the one click it makes is the left-menu item of the page asked for. It never types,
// submits or presses anything else. It shows what the user's Frigus role shows on the website, nothing more — a page the
// role does not have is refused. It reaches no address but the configured Frigus one.
//
// Needs Node 22+ (global WebSocket) and Chrome or Edge. FRIGUS_BROWSER may name the browser's .exe.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PAGES = Object.freeze({
  dashboard: { hub: 'pulse', label: 'Profit Pulse (owner dashboard)' },
  projects: { hub: 'sales', label: 'Projects Monitoring' },
  service_reports: { hub: 'activity', label: 'SRs Monitoring' },
  clients: { hub: 'clients', label: 'Clients' },
  cash_flow: { hub: 'cash', label: 'Cash Flow Monitoring' },
});

const CANDIDATES = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  path.join(os.homedir(), 'AppData', 'Local', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
];

export function findBrowser(env = process.env) {
  const named = String(env.FRIGUS_BROWSER || '').trim();
  if (named) {
    if (!fs.existsSync(named)) throw new Error(`FRIGUS_BROWSER points to ${named}, which does not exist.`);
    return named;
  }
  const hit = CANDIDATES.find((p) => fs.existsSync(p));
  if (!hit) throw new Error('No Chrome or Edge was found on this computer. Install one, or set FRIGUS_BROWSER to its .exe.');
  return hit;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}.`);
    await sleep(150);
  }
}

class Cdp {
  constructor(ws) {
    this.ws = ws; this.n = 0; this.pending = new Map(); this.events = [];
    this.inflight = new Set(); this.lastNet = Date.now();   // the page's own requests, to know when its figures have arrived
    ws.addEventListener('message', (e) => {
      const m = JSON.parse(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString());
      if (m.id && this.pending.has(m.id)) {
        const p = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`)); else p.resolve(m.result);
      } else if (m.method) {
        if (m.method === 'Network.requestWillBeSent') { this.inflight.add(m.params.requestId); this.lastNet = Date.now(); }
        else if (m.method === 'Network.loadingFinished' || m.method === 'Network.loadingFailed') { this.inflight.delete(m.params.requestId); this.lastNet = Date.now(); }
        else this.events.push(m);
      }
    });
  }
  /** No request in flight for quietMs. */
  idle(quietMs) { return this.inflight.size === 0 && Date.now() - this.lastNet >= quietMs; }
  send(method, params = {}, sessionId) {
    const id = ++this.n;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method}: no answer from the browser`)); }, 30_000);
      this.pending.set(id, { method, resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }
  seen(method, sessionId) { return this.events.some((e) => e.method === method && (!sessionId || e.sessionId === sessionId)); }
}

/**
 * @param {{ base: string, cookies: {name:string,value:string}[], page: keyof PAGES, width?: number, height?: number, env?: object }} o
 * @returns {Promise<{ data: string, mimeType: string, page: string, title: string }>} base64 JPEG
 */
export async function screenshot({ base, cookies, page = 'dashboard', width = 1366, height = 900, env = process.env }) {
  if (typeof WebSocket !== 'function') throw new Error('Screenshots need Node.js 22 or newer (this is ' + process.version + ').');
  const target = PAGES[page];
  if (!target) throw new Error(`Unknown page "${page}". Pages: ${Object.keys(PAGES).join(', ')}.`);
  const origin = new URL(base).origin;
  const browserPath = findBrowser(env);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'frigus-shot-'));
  const child = spawn(browserPath, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio',
    '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${width},${height}`, 'about:blank',
  ], { stdio: 'ignore', windowsHide: true });
  let ws;
  try {
    const portFile = path.join(profile, 'DevToolsActivePort');
    const [port, wsPath] = await until(() => {
      try { const t = fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/); return t.length >= 2 ? t : null; } catch { return null; }
    }, 20_000, 'the browser to start');
    ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
    await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', () => rej(new Error('Could not connect to the browser.')), { once: true }); });
    const cdp = new Cdp(ws);
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Network.enable', {}, s);
    for (const c of cookies) {
      await cdp.send('Network.setCookie', { name: c.name, value: c.value, url: origin, path: '/', httpOnly: true, secure: origin.startsWith('https:'), sameSite: 'Lax' }, s);
    }
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }, s);
    await cdp.send('Page.enable', {}, s);
    await cdp.send('Page.navigate', { url: `${origin}/` }, s);
    await until(() => cdp.seen('Page.loadEventFired', s), 30_000, 'Frigus to load');
    const js = async (expression) => (await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, s)).result.value;
    const state = await until(async () => {
      const v = await js(`(() => { if (window.me && document.querySelector('.nav-item')) return 'in';
        const f = document.querySelector('input[type=password]'); return f && f.offsetParent ? 'login' : ''; })()`);
      return v || null;
    }, 25_000, 'Frigus to sign in');
    if (state === 'login') throw new Error('Frigus showed its sign-in page: this connection\'s session was not accepted. Run setup --check.');
    const clicked = await js(`(() => { const b = document.querySelector('.nav-item[data-hub="${target.hub}"]');
      if (!b || b.style.display === 'none' || !b.offsetParent) return 'hidden'; b.click(); return 'ok'; })()`);
    if (clicked !== 'ok') throw new Error(`Your Frigus role does not have the "${target.label}" page.`);
    // Loaded = the page's menu item is active, no loading marker is left in the page (the app shows "Loading …" with
    // .loading, .ui-loading or a *-loading status), and the network has been quiet for a moment — every figure arrived.
    const LOADING = "#view .loading, #view .ui-loading, #view [class*='-loading'], #view [role=status][aria-live]:not(:empty)";
    const ready = async () => cdp.idle(800) && await js(`document.querySelector('.nav-item.is-active')?.dataset.hub === '${target.hub}'
      && ![...document.querySelectorAll("${LOADING}")].some((el) => el.offsetParent !== null && /loading/i.test(el.textContent || el.className))`);
    await until(ready, 45_000, `the ${target.label} page to load`);
    await sleep(600);   // fonts and the last paint
    const title = await js(`(document.querySelector('#hub-title')?.textContent || document.title || '').trim()`);
    const shot = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 }, s);
    try { await cdp.send('Browser.close'); } catch { /* closing anyway */ }
    return { data: shot.data, mimeType: 'image/jpeg', page, title };
  } finally {
    try { ws?.close(); } catch { /* already closed */ }
    await sleep(300);
    try { child.kill(); } catch { /* already gone */ }
    for (let i = 0; i < 10; i++) {   // the browser can hold its profile for a moment after exiting
      try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await sleep(300); }
    }
  }
}
