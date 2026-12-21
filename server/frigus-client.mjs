// Frigus MCP · the HTTP client. Signs in to a Frigus server as ONE user and calls its existing /api routes.
//
// Nothing here decides what a user may see or do: every role check, every validation, the cost caps and the
// retry protection (entry keys) stay on the server, exactly as for the browser app. This client only carries the
// session cookie, signs in again when the 8-hour session runs out, and turns a refusal into a readable error.
//
// No Origin or Referer header is ever sent: the server's origin guard (web/origin-guard.js) admits a same-origin,
// non-browser client that sends neither, and refuses one that sends an origin it does not list.

export class FrigusError extends Error {
  constructor(message, { status = 0, body = null } = {}) {
    super(message);
    this.name = 'FrigusError';
    this.status = status;
    this.body = body;
  }
}

const trimSlash = (s) => String(s || '').replace(/\/+$/, '');

export class FrigusClient {
  /**
   * @param {{ url: string, username: string, passwordSource: () => string, fetchImpl?: typeof fetch, timeoutMs?: number }} opts
   *   passwordSource is called at each sign-in, so the password is not held in memory between sign-ins.
   */
  constructor({ url, username, passwordSource, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
    this.base = trimSlash(url);
    this.username = username;
    this.passwordSource = passwordSource || (() => '');
    this.fetch = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.jar = new Map();   // cookie name → value (the server picks a per-instance session cookie name)
    this.user = null;
    this.signingIn = null;
  }

  cookieHeader() {
    return [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  storeCookies(res) {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const line of list) {
      const first = String(line).split(';')[0];
      const eq = first.indexOf('=');
      if (eq < 1) continue;
      const name = first.slice(0, eq).trim();
      const value = first.slice(eq + 1).trim();
      if (!value) this.jar.delete(name); else this.jar.set(name, value);
    }
  }

  async raw(method, path, { query, body } = {}) {
    let url = this.base + path;
    if (query && typeof query === 'object') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
      const s = qs.toString();
      if (s) url += (url.includes('?') ? '&' : '?') + s;
    }
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.Cookie = cookie;
    let res;
    try {
      res = await this.fetch(url, {
        method, headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'manual',
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const why = e?.name === 'TimeoutError' ? `no answer within ${this.timeoutMs / 1000}s` : (e?.cause?.code || e?.message || String(e));
      throw new FrigusError(`Could not reach Frigus at ${this.base} (${why}).`, { status: 0 });
    }
    this.storeCookies(res);
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch { data = { raw: text.slice(0, 2000) }; } }
    return { status: res.status, ok: res.ok, data };
  }

  async login() {
    if (this.signingIn) return this.signingIn;
    this.signingIn = (async () => {
      const password = this.username ? this.passwordSource() : '';
      if (!this.username || !password) {
        throw new FrigusError('Frigus sign-in is not configured. Run `node scripts/setup.mjs`, or set FRIGUS_USERNAME and FRIGUS_PASSWORD.');
      }
      this.jar.clear();
      const r = await this.raw('POST', '/api/auth/login', { body: { username: this.username, password } });
      if (!r.ok) {
        const msg = r.data?.error || `HTTP ${r.status}`;
        throw new FrigusError(`Frigus sign-in failed: ${msg}`, { status: r.status, body: r.data });
      }
      this.user = r.data;
      return this.user;
    })();
    try { return await this.signingIn; } finally { this.signingIn = null; }
  }

  /**
   * Call an /api route. `path` is relative to /api (e.g. '/projects'). Signs in first if needed, and once more
   * if the session has expired — a 401 is answered by requireAuth before any route runs, so repeating the call
   * cannot record anything twice.
   */
  async api(method, path, { query, body } = {}) {
    if (!this.jar.size) await this.login();
    let r = await this.raw(method, '/api' + path, { query, body });
    if (r.status === 401) {
      await this.login();
      r = await this.raw(method, '/api' + path, { query, body });
    }
    if (!r.ok) {
      const d = r.data || {};
      let msg = d.error || d.message || `HTTP ${r.status}`;
      if (d.message && d.error && d.message !== d.error) msg = `${d.error}: ${d.message}`;
      if (d.mustChange) msg += ' (Sign in to Frigus in the browser and change the temporary password first.)';
      throw new FrigusError(msg, { status: r.status, body: d });
    }
    return r.data;
  }

  /**
   * Issue a one-time entry key (RETRY-PROTECTION): the server requires one on money-like writes so that the same
   * submission sent twice is recorded once. Returns the key, or null where the server runs keyless (local dev).
   */
  async entryKey(scope, target) {
    const d = await this.api('POST', '/entry-keys', { body: { scope, target } });
    if (d?.keyless) return null;
    if (!d?.entry_key) throw new FrigusError('Frigus did not issue an entry key for this write.', { body: d });
    return d.entry_key;
  }

  /**
   * A keyed write: issue the key, send the write, and if the answer is lost on the way back send the SAME write
   * under the SAME key once more — the server then answers with the entry it already recorded instead of a second one.
   */
  async keyedWrite(scope, target, method, path, body) {
    const key = await this.entryKey(scope, target);
    const send = () => this.api(method, path, { body: key ? { ...body, entry_key: key } : body });
    try {
      return await send();
    } catch (e) {
      if (key && e instanceof FrigusError && e.status === 0) return await send();
      throw e;
    }
  }

  async me() {
    if (!this.jar.size) await this.login();
    let r = await this.raw('GET', '/api/auth/me');
    if (r.status === 401) { await this.login(); r = await this.raw('GET', '/api/auth/me'); }
    if (!r.ok) throw new FrigusError(r.data?.error || `HTTP ${r.status}`, { status: r.status, body: r.data });
    this.user = r.data;
    return r.data;
  }

  /** The live session cookie(s), checked first, for the screenshot browser. Never logged, never returned to the assistant. */
  async sessionCookies() {
    await this.me();
    return [...this.jar.entries()].map(([name, value]) => ({ name, value }));
  }
}
