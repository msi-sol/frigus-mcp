// Frigus MCP · the tools. Each one is a thin, named call to an existing Frigus /api route.
//
// The server stays the authority: it checks the signed-in user's role on every route, validates every write, applies
// the cost caps and the status gates, and refuses what the browser app would refuse. A refusal comes back to the
// assistant as the server's own words. Nothing here re-implements a business rule.
//
// Read tools carry readOnlyHint; write tools carry destructiveHint where they change or remove existing records, so
// Claude and Codex ask before running them.

const PIPELINE = ['Inquiry', 'Quotation', 'Waiting for Approval', 'Approved', 'Ongoing', 'For Billing', 'Billed', 'Paid', 'Cancelled', 'Free of Charge', 'Admin'];
const CATEGORIES = ['Cleaning', 'Preventive Maintenance', 'Repair', 'Supply & Delivery', 'Installation'];
const enc = encodeURIComponent;
import { fit, SECTION_PROPS } from './fit.mjs';
import { screenshot, PAGES } from './screenshot.mjs';

// ── confirmation previews · for deletes, cancelling and money, the server states EXACTLY what will happen and a person must
// say yes before it runs (frigus-mcp.mjs: a dialog where the app supports one, otherwise a one-time code the assistant only
// gets by asking). A tool's `confirm` returns that sentence, or null when the call needs no extra confirmation.
const peso = (n) => `₱${Number(n || 0).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
async function findBill(c, id) {
  const d = await c.api('GET', '/payables');
  const bill = (d.bills || d.payables || []).find((b) => Number(b.id) === id);
  if (!bill) throw new Error(`There is no supplier bill #${id}. Nothing was changed.`);
  return bill;
}

// The GET routes frigus_api_get may read: an ALLOW-list (OWASP MCP cheat sheet: fixed, named operations), so a test,
// auth, settings or future route is never reachable through it by accident. A placeholder is one path segment of safe characters.
const SEG = '[A-Za-z0-9._-]{1,64}';
export const API_GET_ALLOWLIST = [
  '/receivables', '/collections', '/cash-collected', '/for-collection', '/ready-to-bill', '/invoices/{id}', '/clients',
  '/client/{id}/receivables', '/client/{id}/marked-billed', '/client/{id}/soa', '/cashflow', '/cash/exposure', '/cash-requests',
  '/insights', '/badges', '/contracts', '/contract/{id}', '/payables', '/technicians', '/technicians/scorecard',
  '/payroll', '/payroll/periods', '/service-reports/{sr}', '/stage/{key}', '/projects/next-q',
  '/projects/{q}/components', '/projects/{q}/closeout', '/projects/{q}/forecast', '/projects/{q}/revenue', '/projects/{q}/value',
  '/project/{q}/exposure', '/reports/clients', '/reports/payables', '/reports/quote-actual', '/reports/cash-forecast', '/reports/dp-check',
  '/finance/forecast', '/finance/revenue', '/finance/combined-expenses', '/finance/owner-summary', '/finance/project-budget',
  '/finance/closeout', '/whats-left/list/{key}', '/finance/forecast/list/{key}', '/finance/revenue/list/{key}',
  '/attribution/queue', '/attribution/{rfp}', '/import-batches',
].map((label) => ({ label, re: new RegExp(`^${label.replace(/\{[a-z]+\}/g, SEG)}$`) }));
export const isAllowedGetPath = (p) => typeof p === 'string' && !p.includes('..') && API_GET_ALLOWLIST.some((r) => r.re.test(p));

// ── tiny argument validator (JSON Schema subset: type, enum, required, minimum, items; unknown keys refused) ─────────
export function validate(schema, args, where = 'arguments') {
  const errs = [];
  const v = args ?? {};
  if (typeof v !== 'object' || Array.isArray(v)) return [`${where} must be an object`];
  const props = schema.properties || {};
  for (const r of schema.required || []) if (v[r] === undefined || v[r] === null || v[r] === '') errs.push(`"${r}" is required`);
  for (const [k, val] of Object.entries(v)) {
    const p = props[k];
    if (!p) { if (schema.additionalProperties === false) errs.push(`unknown field "${k}"`); continue; }
    if (val === undefined || val === null) continue;
    const types = [].concat(p.type || []);
    const ok = !types.length || types.some((t) => (
      t === 'integer' ? Number.isInteger(val)
        : t === 'number' ? typeof val === 'number' && Number.isFinite(val)
          : t === 'array' ? Array.isArray(val)
            : t === 'object' ? typeof val === 'object' && !Array.isArray(val)
              : typeof val === t));
    if (!ok) { errs.push(`"${k}" must be ${types.join(' or ')}`); continue; }
    if (p.enum && !p.enum.includes(val)) errs.push(`"${k}" must be one of: ${p.enum.join(', ')}`);
    if (typeof val === 'number' && p.minimum !== undefined && val < p.minimum) errs.push(`"${k}" must be at least ${p.minimum}`);
    if (Array.isArray(val) && p.items?.type) {
      if (val.some((x) => typeof x !== p.items.type)) errs.push(`every item of "${k}" must be ${p.items.type}`);
      if (p.items.enum && val.some((x) => !p.items.enum.includes(x))) errs.push(`"${k}" items must be among: ${p.items.enum.join(', ')}`);
    }
  }
  return errs;
}

const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
const int = (description, extra = {}) => ({ type: 'integer', description, ...extra });
const bool = (description) => ({ type: 'boolean', description });
const date = (description) => str(`${description} (YYYY-MM-DD; Asia/Manila business date)`);
const Q = str('Project Q# exactly as Frigus shows it, e.g. "FQ-2026-0123"');

const READ = { readOnlyHint: true, openWorldHint: false };
const CREATE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const CHANGE = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };

/** Keep only the listed keys that are present (the server already removed what the role may not see). */
const only = (o, keys) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
/** Copy the defined, non-blank fields of args into a request body. */
const bodyOf = (args, keys) => Object.fromEntries(keys.filter((k) => args[k] !== undefined && args[k] !== null && args[k] !== '').map((k) => [k, args[k]]));

const PROJECT_SUMMARY_KEYS = ['q_number', 'status', 'category', 'client_id', 'client_name', 'location', 'sales_price', 'date_inquired',
  'date_billed', 'date_paid', 'progress_pct', 'field_status', 'last_sr_note', 'last_followup', 'followup_days', 'age_days',
  'is_cash_blocked', 'needs_request', 'requested', 'invoice_id', 'receipts_to_allocate'];

const BASE_TOOLS = [
  // ───────────────────────────── READ ─────────────────────────────
  {
    name: 'frigus_whoami',
    title: 'Who am I in Frigus',
    description: 'Show the Frigus user this connection is signed in as, and their role (owner, finance, office or headtech). The role decides which figures and actions Frigus allows.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, c) => c.me(),
  },
  {
    name: 'frigus_list_projects',
    title: 'List / search projects',
    description: 'List Frigus projects (jobs, by Q#) with their pipeline status, client, progress and follow-up age, plus the count per status. Filter by status, client or free text. Use this to answer "what is the status of my projects / of client X".',
    inputSchema: obj({
      status: { type: 'array', items: { type: 'string', enum: PIPELINE }, description: `Only these statuses. Pipeline order: ${PIPELINE.join(' → ')}` },
      search: str('Case-insensitive text matched against Q#, client name, location and category'),
      client_id: int('Only this client'),
      limit: int('Most rows to return (default 50; 15 with detail "full"; max 500)', { minimum: 1 }),
      detail: str('"summary" (default) or "full" (every field the server returns for your role)', { enum: ['summary', 'full'] }),
    }),
    annotations: READ,
    run: async (a, c) => {
      const d = await c.api('GET', '/projects');
      let rows = d.projects || [];
      if (a.status?.length) rows = rows.filter((r) => a.status.includes(r.status));
      if (a.client_id) rows = rows.filter((r) => Number(r.client_id) === a.client_id);
      if (a.search) {
        const s = a.search.toLowerCase();
        rows = rows.filter((r) => [r.q_number, r.client_name, r.location, r.category].some((x) => String(x ?? '').toLowerCase().includes(s)));
      }
      const limit = Math.min(a.limit || (a.detail === 'full' ? 15 : 50), 500);
      return {
        matched: rows.length,
        returned: Math.min(rows.length, limit),
        counts_by_status: d.counts,
        projects: rows.slice(0, limit).map((r) => (a.detail === 'full' ? r : only(r, PROJECT_SUMMARY_KEYS))),
      };
    },
  },
  {
    name: 'frigus_get_project',
    title: 'Get one project',
    description: 'Everything Frigus holds on one project for your role: client and contact, status, quotation and budget, expenses/requests, service reports, invoices, payments, receipts and History.',
    inputSchema: obj({ q_number: Q }, ['q_number']),
    annotations: READ,
    run: async (a, c) => c.api('GET', `/project/${enc(a.q_number)}`),
  },
  {
    name: 'frigus_list_clients',
    title: 'List / search clients',
    description: 'List Frigus clients (id and name; overdue figures for roles that may see them). Use the id when creating a project.',
    inputSchema: obj({ search: str('Case-insensitive part of the client name') }),
    annotations: READ,
    run: async (a, c) => {
      const d = await c.api('GET', '/lookups');
      let rows = d.clients || [];
      if (a.search) { const s = a.search.toLowerCase(); rows = rows.filter((r) => String(r.name).toLowerCase().includes(s)); }
      return { count: rows.length, clients: rows };
    },
  },
  {
    name: 'frigus_get_client',
    title: 'Get one client',
    description: 'A client\'s card: name, contact person, phone, email, address. Owner, finance and office.',
    inputSchema: obj({ id: int('Client id') }, ['id']),
    annotations: READ,
    run: async (a, c) => c.api('GET', `/clients/${a.id}`),
  },
  {
    name: 'frigus_lookups',
    title: 'Reference lists',
    description: 'The lists Frigus forms use: technicians, people cash can be released to, project categories, pipeline statuses and the cost caps.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, c) => {
      const d = await c.api('GET', '/lookups');
      return { ...d, clients: `${(d.clients || []).length} clients — use frigus_list_clients` };
    },
  },
  {
    name: 'frigus_dashboard_summary',
    title: 'Owner / finance summary',
    description: 'The Profit Pulse summary: sales, collections, receivables, expenses and profit figures. Owner and finance only.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, c) => c.api('GET', '/summary'),
  },
  {
    name: 'frigus_whats_left',
    title: 'What is left to do',
    description: 'The "What\'s left" worklist: what still has to be billed, collected, released or liquidated. Owner and finance only.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, c) => c.api('GET', '/whats-left'),
  },
  {
    name: 'frigus_recent_activity',
    title: 'Recent field activity',
    description: 'Recent service reports (site visits) across projects, newest first: date, progress, field status and notes. Pages with offset/limit.',
    inputSchema: obj({}),
    annotations: READ,
    run: async (_a, c) => c.api('GET', '/activity'),
    defaultSection: 'reports',
  },
  {
    name: 'frigus_get_expense',
    title: 'Get one expense / request',
    description: 'One expense or cash request by its RFP number: amounts requested, released and liquidated, custodian, state and attachments.',
    inputSchema: obj({ rfp_number: str('RFP number as Frigus shows it') }, ['rfp_number']),
    annotations: READ,
    run: async (a, c) => c.api('GET', `/expense/${enc(a.rfp_number)}`),
  },
  {
    name: 'frigus_list_payables',
    title: 'List supplier bills',
    description: 'Supplier bills (payables) with balance, due date and age; open bills first. Owner and finance only.',
    inputSchema: obj({ open_only: bool('Only bills not yet fully paid (default true)') }),
    annotations: READ,
    run: async (a, c) => {
      const d = await c.api('GET', '/payables');
      if (a.open_only === false) return d;
      const bills = (d.bills || d.payables || []).filter((b) => b.status !== 'Paid');
      return { ...d, bills, payables: undefined };
    },
  },
  {
    name: 'frigus_api_get',
    title: 'Read any Frigus API route',
    description: `Read-only access to the other Frigus reports, limited to these GET routes: ${API_GET_ALLOWLIST.map((r) => r.label).join(', ')}. The server applies your role.`,
    inputSchema: obj({
      path: str('One of the listed routes with its placeholder filled in, e.g. "/receivables" or "/invoices/42"'),
      query: { type: 'object', description: 'Optional query-string parameters (string, number or boolean values)' },
    }, ['path']),
    annotations: READ,
    run: async (a, c) => {
      const p = String(a.path).trim();
      if (!isAllowedGetPath(p)) throw new Error(`"${p}" is not one of the routes this tool may read. Allowed: ${API_GET_ALLOWLIST.map((r) => r.label).join(', ')}`);
      const query = {};
      for (const [k, v] of Object.entries(a.query || {})) {
        if (!/^[a-z_][a-z0-9_]{0,40}$/i.test(k) || !['string', 'number', 'boolean'].includes(typeof v)) throw new Error(`query "${k}" must be a short name with a string, number or boolean value.`);
        query[k] = v;
      }
      return c.api('GET', p, { query });
    },
  },

  {
    name: 'frigus_screenshot',
    title: 'Screenshot a Frigus page',
    description: `A picture of a Frigus page exactly as the user sees it on the website, signed in as them (their role applies): ${Object.entries(PAGES).map(([k, v]) => `"${k}" = ${v.label}`).join(', ')}. Use it when the user asks to SEE the page or wants a screenshot; for numbers to work with, the read tools are better. Read-only: it opens the page and takes the picture, nothing else. Needs Chrome or Edge on this computer.`,
    inputSchema: obj({
      page: str('Which page (default "dashboard")', { enum: Object.keys(PAGES) }),
      height: int('Picture height in pixels, 600 to 2400 (default 900). Taller shows more of a long page.', { minimum: 600 }),
    }),
    annotations: READ,
    run: async (a, c) => {
      const page = a.page || 'dashboard';
      const shot = await screenshot({ base: c.base, cookies: await c.sessionCookies(), page, height: Math.min(a.height || 900, 2400) });
      return { __content: [
        { type: 'text', text: `Screenshot of Frigus — ${PAGES[page].label} (page title "${shot.title}"), signed in as ${c.user?.username} (${c.user?.role}), taken ${new Date().toISOString()}.` },
        { type: 'image', data: shot.data, mimeType: shot.mimeType },
      ] };
    },
  },

  // ───────────────────────────── WRITE ─────────────────────────────
  {
    name: 'frigus_create_client',
    title: 'Create a client',
    description: 'Add a client to Frigus. If a client with exactly this name exists, Frigus returns that one instead (created: false). Owner, finance and office.',
    inputSchema: obj({
      name: str('Client name'), contact_person: str('Contact person'), phone: str('Phone'), email: str('Email'), address: str('Address'),
    }, ['name']),
    annotations: CREATE,
    write: true,
    run: async (a, c) => c.api('POST', '/clients', { body: bodyOf(a, ['name', 'contact_person', 'phone', 'email', 'address']) }),
  },
  {
    name: 'frigus_update_client',
    title: 'Update a client',
    description: 'Change a client\'s name or contact details. Only the fields you pass change; the rest are kept. Owner, finance and office.',
    inputSchema: obj({
      id: int('Client id'), name: str('New name'), contact_person: str('Contact person'), phone: str('Phone'), email: str('Email'), address: str('Address'),
    }, ['id']),
    annotations: CHANGE,
    write: true,
    run: async (a, c) => {
      // The route replaces every field (a missing one becomes blank), so start from the stored card.
      const cur = await c.api('GET', `/clients/${a.id}`);
      const body = { ...only(cur, ['name', 'contact_person', 'phone', 'email', 'address']), ...bodyOf(a, ['name', 'contact_person', 'phone', 'email', 'address']) };
      await c.api('PUT', `/clients/${a.id}`, { body });
      return { ok: true, client: { id: a.id, ...body } };
    },
  },
  {
    name: 'frigus_create_project',
    title: 'Create a project (Q#)',
    description: 'Open a new project / quotation. Leave q_number out and Frigus issues the next system Q#. Frigus applies its own rules (credit block on overdue clients, who may start a project at which status, quotation completeness). Owner, office and headtech.',
    inputSchema: obj({
      client_id: int('Client id (see frigus_list_clients / frigus_create_client)'),
      category: str('Job category', { enum: CATEGORIES }),
      status: str('Starting status (default Inquiry)', { enum: PIPELINE }),
      date_inquired: date('Date the client inquired'),
      sales_price: num('Quoted sales price, PHP', { minimum: 0 }),
      est_parts: num('Estimated parts cost, PHP', { minimum: 0 }),
      est_labor: num('Estimated labor cost, PHP', { minimum: 0 }),
      est_consumables: num('Estimated consumables cost, PHP', { minimum: 0 }),
      est_days: num('Estimated days of work', { minimum: 0 }),
      has_unit: bool('The job supplies a unit (equipment)'),
      technicians: { type: 'array', items: { type: 'string' }, description: 'Technician names (see frigus_lookups)' },
      budget_reason: str('Reason when the planned cost is above the usual cap'),
      q_number: str('Only for a legacy/manual Q#. Leave out to get the next system number.'),
    }, ['client_id', 'category']),
    annotations: CREATE,
    write: true,
    run: async (a, c) => {
      const body = { ...bodyOf(a, ['client_id', 'category', 'status', 'date_inquired', 'sales_price', 'est_parts', 'est_labor', 'est_consumables', 'est_days', 'has_unit', 'technicians', 'budget_reason', 'q_number']) };
      return c.api('POST', '/projects', { body });
    },
  },
  {
    name: 'frigus_update_project',
    title: 'Edit a project',
    description: 'Change a project\'s details: client, category, date inquired, unit flag, sales price, estimates, days. Only the fields you pass change. Every change is written to the project History. Owner, office and headtech.',
    inputSchema: obj({
      q_number: Q,
      client_id: int('Move the project to this client'),
      category: str('Job category', { enum: CATEGORIES }),
      date_inquired: date('Date inquired'),
      has_unit: bool('The job supplies a unit'),
      sales_price: num('Sales price, PHP', { minimum: 0 }),
      est_parts: num('Estimated parts, PHP', { minimum: 0 }),
      est_labor: num('Estimated labor, PHP', { minimum: 0 }),
      est_consumables: num('Estimated consumables, PHP', { minimum: 0 }),
      est_days: num('Estimated days', { minimum: 0 }),
      budget_reason: str('Reason when the planned cost is above the usual cap'),
    }, ['q_number']),
    annotations: CHANGE,
    write: true,
    run: async (a, c) => {
      const body = { ...bodyOf(a, ['client_id', 'category', 'date_inquired', 'has_unit', 'sales_price', 'est_parts', 'est_labor', 'est_consumables', 'est_days', 'budget_reason']) };
      if (!Object.keys(body).length) throw new Error('Pass at least one field to change.');
      return c.api('PUT', `/projects/${enc(a.q_number)}`, { body });
    },
  },
  {
    name: 'frigus_set_project_status',
    title: 'Move a project to another status',
    description: `Move a project along the pipeline (${PIPELINE.slice(0, 7).join(' → ')}). Frigus checks the move: quotation completeness, client approval for won stages, and billing (Billed) is owner/finance only and needs the amount and date. Cancel with frigus_cancel_project; Paid comes from recorded payments, not from this tool.`,
    inputSchema: obj({
      q_number: Q,
      status: str('Target status', { enum: PIPELINE.filter((s) => s !== 'Cancelled' && s !== 'Paid') }),
      amount: num('Invoice amount, PHP — only when moving to Billed', { minimum: 0 }),
      date: date('Billing date — only when moving to Billed'),
      allow_extra: bool('Only when billing more than is left of the quote, on purpose'),
    }, ['q_number', 'status']),
    annotations: CHANGE,
    write: true,
    confirm: async (a) => (a.status === 'Billed'
      ? `BILL project ${a.q_number}: create an invoice of ${a.amount != null ? peso(a.amount) : '(no amount given)'}${a.date ? ` dated ${a.date}` : ''}${a.allow_extra ? ', MORE than is left of the quote' : ''}.`
      : null),
    run: async (a, c) => c.api('POST', `/projects/${enc(a.q_number)}/status`, { body: bodyOf(a, ['status', 'amount', 'date', 'allow_extra']) }),
  },
  {
    name: 'frigus_cancel_project',
    title: 'Cancel a project',
    description: 'Cancel a project. Frigus refuses a paid job and one with collected payments. It can be reopened later by owner/finance. Owner and finance.',
    inputSchema: obj({ q_number: Q }, ['q_number']),
    annotations: CHANGE,
    write: true,
    confirm: async (a, c) => {
      const d = await c.api('GET', `/project/${enc(a.q_number)}`);
      const p = d.project || d;
      return `CANCEL project ${a.q_number} — ${p.client_name || 'client ?'}, ${p.category || ''}, now "${p.status}"${p.sales_price != null ? `, ${peso(p.sales_price)}` : ''}. It stays in Frigus as Cancelled and owner/finance can reopen it.`;
    },
    run: async (a, c) => c.api('POST', `/projects/${enc(a.q_number)}/cancel`, { body: {} }),
  },
  {
    name: 'frigus_log_followup',
    title: 'Log a client follow-up',
    description: 'Record that the client was followed up on a project (call, email, visit…) with the outcome. Owner, finance and office.',
    inputSchema: obj({
      q_number: Q,
      method: str('How, e.g. Call, Viber, Email, Visit'),
      outcome: str('What the client said'),
      note: str('Any further note'),
      date: date('Follow-up date (default today)'),
    }, ['q_number']),
    annotations: CREATE,
    write: true,
    run: async (a, c) => c.api('POST', `/projects/${enc(a.q_number)}/followup`, { body: bodyOf(a, ['method', 'outcome', 'note', 'date']) }),
  },
  {
    name: 'frigus_log_service_report',
    title: 'Log a service report (site visit)',
    description: 'Record a service report on a project: visit date, technicians, progress %, field status and notes. Owner, office and headtech.',
    inputSchema: obj({
      q_number: Q,
      report_date: date('Visit date (default today)'),
      technicians: { type: 'array', items: { type: 'string' }, description: 'Technician names (see frigus_lookups)' },
      progress_pct: num('Progress, 0–100', { minimum: 0 }),
      status: str('Field status as used in Frigus service reports'),
      notes: str('What was done / found'),
      contact_person: str('Site contact person'),
      phone: str('Site contact phone'),
      sr_number: str('Only for a paper SR number; leave out to let Frigus number it'),
    }, ['q_number']),
    annotations: CREATE,
    write: true,
    run: async (a, c) => c.api('POST', '/service-reports', { body: bodyOf(a, ['q_number', 'report_date', 'technicians', 'progress_pct', 'status', 'notes', 'contact_person', 'phone', 'sr_number']) }),
  },
  {
    name: 'frigus_request_expense',
    title: 'Request cash / file an expense request',
    description: 'File a cash request (RFP). OpEx needs a project Q# and a sub-category (Parts, Labor or Consumables); Admin and Overhead are company-level. The request starts PENDING — releasing cash stays a separate owner/finance step in Frigus. Uses Frigus\'s retry protection, so a repeated call is recorded once. Owner, finance, office and headtech.',
    inputSchema: obj({
      class: str('Expense type', { enum: ['OpEx', 'Admin', 'Overhead'] }),
      q_number: str('Project Q# — required for OpEx'),
      sub: str('Sub-category — for OpEx: Parts, Labor or Consumables'),
      amount: num('Amount requested, PHP', { minimum: 0.01 }),
      description: str('What the cash is for'),
      pay_type: str('Pay type (default Lump-Sum)'),
      person_released_to: str('Who will receive the cash (see frigus_lookups people)'),
    }, ['class', 'amount', 'description']),
    annotations: CREATE,
    write: true,
    confirm: async (a) => `FILE A CASH REQUEST of ${peso(a.amount)} — ${a.class}${a.sub ? ` / ${a.sub}` : ''}${a.class === 'OpEx' ? ` on Q# ${a.q_number || '?'}` : ' (company level)'}, for "${a.description}"${a.person_released_to ? `, cash to ${a.person_released_to}` : ''}. It starts pending; releasing the cash stays a separate step in Frigus.`,
    run: async (a, c) => {
      const qn = a.class === 'OpEx' ? String(a.q_number || '').trim() : '';
      if (a.class === 'OpEx' && !qn) throw new Error('An OpEx request needs q_number.');
      const body = { class: a.class, q_number: qn || null, sub: a.sub || null, amount_released: a.amount, description: a.description, pay_type: a.pay_type, person_released_to: a.person_released_to };
      return c.keyedWrite('expense-request', qn ? `project:${qn}` : 'company', 'POST', '/expenses', body);
    },
  },
  {
    name: 'frigus_create_payable',
    title: 'Record a supplier bill',
    description: 'Record a bill from a supplier (a payable), optionally against a project. Owner and finance.',
    inputSchema: obj({
      supplier: str('Supplier name'),
      amount: num('Bill amount, PHP', { minimum: 0.01 }),
      description: str('What the bill is for'),
      q_number: str('Project Q# the bill belongs to, if any'),
      date_billed: date('Bill date (default today)'),
      due_date: date('Due date'),
    }, ['supplier', 'amount']),
    annotations: CREATE,
    write: true,
    run: async (a, c) => c.api('POST', '/payables', { body: bodyOf(a, ['supplier', 'amount', 'description', 'q_number', 'date_billed', 'due_date']) }),
  },
  {
    name: 'frigus_pay_payable',
    title: 'Pay a supplier bill',
    description: 'Record a payment against a supplier bill (full or partial). Owner and finance.',
    inputSchema: obj({ id: int('Payable (bill) id'), amount: num('Amount paid, PHP', { minimum: 0.01 }), date: date('Payment date (default today)') }, ['id', 'amount']),
    annotations: CHANGE,
    write: true,
    confirm: async (a, c) => {
      const bill = await findBill(c, a.id);
      const bal = Number(bill.amount) - Number(bill.amount_paid);
      return `PAY ${peso(a.amount)} on supplier bill #${a.id} — ${bill.supplier}, bill ${peso(bill.amount)}, balance now ${peso(bal)} → ${peso(bal - a.amount)} after this${a.date ? `, dated ${a.date}` : ', dated today'}.`;
    },
    run: async (a, c) => c.api('POST', `/payables/${a.id}/pay`, { body: bodyOf(a, ['amount', 'date']) }),
  },
  {
    name: 'frigus_delete_payable',
    title: 'Delete a supplier bill',
    description: 'Delete a supplier bill entered by mistake. Only a bill with NO payment recorded on it: Frigus itself would delete a paid or part-paid bill together with its payments, so this tool refuses those — that stays in the Frigus app. Owner and finance.',
    inputSchema: obj({ id: int('Payable (bill) id') }, ['id']),
    annotations: { ...CHANGE, idempotentHint: true },
    write: true,
    confirm: async (a, c) => {
      const bill = await findBill(c, a.id);
      if (Number(bill.amount_paid) > 0) throw new Error(`Supplier bill #${a.id} (${bill.supplier}) already has ${bill.amount_paid} paid on it. Deleting it would also erase those payments, so it is not done from here — open it in the Frigus app. Nothing was deleted.`);
      return `DELETE supplier bill #${a.id} — ${bill.supplier}, ${peso(bill.amount)}${bill.description ? `, "${bill.description}"` : ''}${bill.q_number ? `, on Q# ${bill.q_number}` : ''}. Nothing has been paid on it. This cannot be undone.`;
    },
    run: async (a, c) => {
      // Checked again here because the Frigus route deletes any bill, payments included (2026-12-21, tested on a sandbox).
      const bill = await findBill(c, a.id);
      if (Number(bill.amount_paid) > 0) throw new Error(`Supplier bill #${a.id} (${bill.supplier}) already has ${bill.amount_paid} paid on it. Deleting it would also erase those payments, so it is not done from here — open it in the Frigus app. Nothing was deleted.`);
      return c.api('POST', `/payables/${a.id}/delete`, { body: {} });
    },
  },
];

// The reads whose answers can be very large (see fit.mjs): they take section/offset/limit and are fitted to a budget.
const SECTIONED = new Set(['frigus_get_project', 'frigus_dashboard_summary', 'frigus_whats_left', 'frigus_recent_activity', 'frigus_api_get', 'frigus_get_expense']);
const SECTION_NOTE = ' Large answers come back as an overview with their big parts as stubs: ask again with section (and offset/limit for lists).';

const CONFIRM_PROP = { confirm_token: { type: 'string', description: 'Only after the person has said yes to the exact confirmation text this tool returned: the code from that text. Never invent one, never reuse one.' } };

export const TOOLS = BASE_TOOLS.map((t) => {
  if (t.confirm) t = { ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...CONFIRM_PROP } } };
  if (!SECTIONED.has(t.name)) return t;
  const run = t.run;
  return {
    ...t,
    description: t.description + SECTION_NOTE,
    inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...SECTION_PROPS } },
    run: async (a, c) => {
      const { section, offset, limit, ...rest } = a;
      const data = await run(rest, c);
      return fit(data, { section: section ?? t.defaultSection, offset, limit });
    },
  };
});

export function toolsFor({ readOnly }) {
  return TOOLS.filter((t) => !(readOnly && t.write));
}
