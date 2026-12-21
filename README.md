# Frigus MCP — use Frigus from Claude and Codex

This repository is an [MCP](https://modelcontextprotocol.io) server for **Frigus**, the job, quotation, billing and
cash system. It is only useful with a Frigus account: it holds no data, passwords or keys. Once it is connected, you can ask Claude (Claude Code or
Claude Desktop) or Codex things like:

- "What's the status of the Acme Cooling jobs?"
- "Show me FQ-2026-0123."
- "Create a quotation for Acme Cooling: Repair, ₱45,000."
- "Log a follow-up on FQ-2026-0123: called, client approves next week."
- "File an OpEx request on FQ-2026-0123: ₱1,500 parts, compressor relay."
- "Show me a screenshot of my Frigus dashboard."

The assistant signs in to Frigus as **you**, with your own Frigus username and password. Frigus then treats it exactly
like you in the browser: your role decides what you can see and change, and every rule of the app still applies.

It needs **Node.js 22 or newer** and nothing else: there are no packages to install. Screenshots also need **Chrome or Edge**.

**Install in one line** (Windows PowerShell, for Claude Code and Codex):

```powershell
irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex
```

It checks Node.js, downloads this plugin to `%USERPROFILE%\.frigus\frigus-mcp`, connects it to Claude Code and Codex,
and asks for your Frigus sign-in. Run it again to update.

**Or let Claude or Codex do it:** paste this as one message in a new Claude Code or Codex chat. The assistant runs the
installer, and you type your password yourself in your own PowerShell window, never in the chat.

```text
Set up the Frigus connector on this Windows computer for me.

1. In PowerShell, run exactly this and show me the result:
   $env:FRIGUS_SKIP_SETUP='1'; irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex
   If it says Node.js is missing or too old, tell me to install the LTS version from https://nodejs.org, then stop.

2. Do NOT ask me for my Frigus password and never type it yourself. Tell me to open my own PowerShell window
   (Start menu > type PowerShell > Enter) and run:
   node "$env:USERPROFILE\.frigus\frigus-mcp\scripts\setup.mjs"
   There I type my Frigus username and password, and answer Read-only (y to start).
   Wait until I say "done".

3. Then run: node "$env:USERPROFILE\.frigus\frigus-mcp\scripts\setup.mjs" --check
   and tell me the result in one line.

4. Tell me to restart this app (or start a new chat) and give me two example questions about my Frigus projects.
```

**Or from the Claude Code plugin marketplace:** `/plugin marketplace add msi-sol/frigus-mcp`, then `/plugin install frigus@frigus`. Full guide: [MARKETPLACE.md](MARKETPLACE.md).

Staff instructions: [SETUP-GUIDE.md](SETUP-GUIDE.md). The rest of this page is for admins.

**Quickest setup (any app):** from the repository folder, run `node scripts/install.mjs`. It registers Frigus in
Claude Code and Codex with the "always ask before a change" settings, backs up each file it changes, and keeps your
other servers. Then run `node scripts/setup.mjs` to save your sign-in. `--dry-run` shows what it would change;
`--uninstall` removes it. The manual steps below do the same by hand.

---

## 1 · Save your Frigus sign-in (once per computer)

From the repository folder:

```powershell
node scripts/setup.mjs
```

It asks for:

- **Nothing about the address:** the plugin only connects to the company's Frigus, `https://frigus3.mavericksolutionsinc.ph`.
  For testing against a copy on your own computer, set `FRIGUS_URL=http://127.0.0.1:4000` first.
- **Username and password.** The password is hidden while you type.
- **Read-only?** Answer `y` if assistants should only look and never change anything.

It signs in once to test them, then saves them to `%USERPROFILE%\.frigus\mcp-config.json`. The password is
**encrypted for your Windows account** (Windows DPAPI), so the file is useless on any other account or computer.

```powershell
node scripts/setup.mjs --check
```

That checks the saved sign-in and shows who you are and your role. `--forget` deletes the saved settings.

> **Use the smallest role that does the job.** An assistant can do anything your account can do. For project work an
> `office` or `headtech` account is safer than `owner`. For questions only, choose read-only.

Instead of the file, you can also set environment variables: `FRIGUS_URL`, `FRIGUS_USERNAME`, `FRIGUS_PASSWORD`
and `FRIGUS_READ_ONLY=1`. Environment variables win over the file.

## 2 · Connect it

### Claude Code: as a plugin

In Claude Code:

```
/plugin marketplace add msi-sol/frigus-mcp
/plugin install frigus@frigus
```

The repository is public, so no GitHub access is needed. You can also add the marketplace from a local
clone, e.g. `/plugin marketplace add C:\Users\<you>\Documents\GitHub\frigus-mcp`. Restart Claude Code, then run `/mcp`:
**frigus** should be listed as connected.

### Claude Code: without the plugin

```powershell
claude mcp add frigus --scope user -- node C:\Users\<you>\Documents\GitHub\frigus-mcp\server\frigus-mcp.mjs
```

### Claude Desktop

Open **Settings → Developer → Edit Config** and add this to `claude_desktop_config.json`, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "frigus": {
      "command": "node",
      "args": ["C:\\Users\\<you>\\Documents\\GitHub\\frigus-mcp\\server\\frigus-mcp.mjs"]
    }
  }
}
```

### Codex (CLI, IDE extension and app)

```powershell
codex mcp add frigus -- node C:\Users\<you>\Documents\GitHub\frigus-mcp\server\frigus-mcp.mjs
```

That is the same as adding this to `%USERPROFILE%\.codex\config.toml`:

```toml
[mcp_servers.frigus]
command = "node"
args = ['C:\Users\<you>\Documents\GitHub\frigus-mcp\server\frigus-mcp.mjs']
```

In Codex, run `/mcp` to see it connected.

All of these use the sign-in saved by `setup.mjs`, so no password goes into any of these configs.

---

## 3 · What it can do

Every tool calls an existing Frigus API route. The Frigus server checks your role and validates the request, exactly
as for the browser app. When Frigus refuses, the assistant is told why, in Frigus's own words.

| Tool | What it does | Who (Frigus role) |
| --- | --- | --- |
| `frigus_whoami` | Who you are signed in as, and your role | everyone |
| `frigus_list_projects` | List or search projects by status, client or text, with counts per status | everyone (figures by role) |
| `frigus_get_project` | Everything on one Q#: quotation, expenses, service reports, invoices, History | everyone (figures by role) |
| `frigus_list_clients` · `frigus_get_client` | Find clients; one client's contact card | everyone · owner/finance/office |
| `frigus_lookups` | Technicians, people, categories, statuses, cost caps | everyone |
| `frigus_dashboard_summary` · `frigus_whats_left` | Profit Pulse summary; what is left to bill, collect, release | owner/finance |
| `frigus_recent_activity` | Recent service reports (site visits) | everyone |
| `frigus_get_expense` · `frigus_list_payables` | One RFP; supplier bills | everyone · owner/finance |
| `frigus_api_get` | Other reports (receivables, cash flow, contracts, payroll…) from a fixed list of read-only routes | by route |
| `frigus_screenshot` | A picture of a Frigus page as you see it on the website: `dashboard`, `projects`, `service_reports`, `clients`, `cash_flow` | the pages your role has |
| `frigus_create_client` · `frigus_update_client` | Add a client; change contact details (only the fields given) | owner/finance/office |
| `frigus_create_project` · `frigus_update_project` | Open a quotation (Frigus issues the Q#); edit its details | owner/office/headtech |
| `frigus_set_project_status` | Move along the pipeline (Billed needs amount + date, owner/finance) | by status |
| `frigus_cancel_project` | Cancel a job (Frigus refuses a paid one) | owner/finance |
| `frigus_log_followup` | Record a client follow-up | owner/finance/office |
| `frigus_log_service_report` | Record a site visit: technicians, progress, notes | owner/office/headtech |
| `frigus_request_expense` | File a cash request (RFP); it starts **pending** | everyone |
| `frigus_create_payable` · `frigus_pay_payable` · `frigus_delete_payable` | Supplier bills. Delete only removes a bill with **no** payment on it: Frigus would erase a part-paid bill's payments with it, so that stays in the app. | owner/finance |

**Screenshots.** `frigus_screenshot` starts the Chrome or Edge already on your computer, **headless** (no window) and with a
fresh, empty profile. It gives that browser only your Frigus session cookie, for the Frigus address only. It opens the
page, clicks only that page's menu item, takes the picture, closes, and deletes the profile. It types and submits nothing,
and shows only what your role shows on the website. A page your role doesn't have is refused. Set `FRIGUS_BROWSER` to
a browser's `.exe` to choose one. It waits until the page has finished loading (no loading message left, the network quiet), so a picture takes a few seconds locally and around 10 over the internet.

**Large answers.** Some Frigus reads are very large. On 45 demo projects the summary is about 220,000 characters.
They come back as an overview instead: every headline figure in full, with each big part as a stub that names its
size. The assistant then asks for the part it needs (`section: "revenue"`) and pages through long lists with
`offset`/`limit`. Nothing is summarised or recomputed: every value shown is exactly what Frigus sent.

**Deliberately not offered:** releasing or liquidating cash, invoices, recording or voiding payments, receipts,
write-offs, payroll posting, settings and users. Those move money or change controls, and they stay in the Frigus app,
where the full forms, checks and confirmations are.

---

## 4 · A person decides: the asking rules

These are the owner's rules (2026-12-21): when something is unclear the assistant **asks**, and an important change
never happens without a person saying yes.

**Ask, don't guess.** On connecting, the server gives the assistant these rules. Before any change it must ask a short
question and wait, when:

1. an image, screenshot or file you sent can't be read, or it isn't sure what it shows or which record it means;
2. the instruction is unclear or could mean more than one thing;
3. a search matches several projects, clients or bills (it lists them and asks which);
4. a value is missing: it never invents a Q#, client, amount, date or person.

Before **every** change it says exactly what will change and waits for a clear yes, one change at a time.

**Every change asks you first, enforced by the app.**

| App | How |
| --- | --- |
| Claude Code | Every change tool carries `_meta["anthropic/requiresUserInteraction"]`. Claude Code asks on **every** call, in every permission mode, with no "don't ask again". `~/.claude/settings.json` also lists them under `permissions.ask`. |
| Codex | `default_tools_approval_mode = "writes"` for the Frigus server, and `approval_mode = "prompt"` on each change tool. |

**Deleting, cancelling and money need your own yes, enforced by the server.** This covers `frigus_delete_payable`,
`frigus_cancel_project`, `frigus_pay_payable`, `frigus_request_expense` and `frigus_set_project_status` to
Billed. The server first works out exactly what will happen, e.g. *"DELETE supplier bill #12 — ABC Supply, ₱2,000.00.
Nothing has been paid on it. This cannot be undone."*, and then:

- **In Claude Code** it shows you that question in a dialog. Only your answer counts: *No* changes nothing and gives the
  assistant no way round it.
- **Elsewhere**, or when the dialog can't be shown, it refuses and returns the text with a one-time code. The assistant
  must show you the text, ask "Continue? (yes/no)", and only after your yes call again with the code. A code works once,
  for 10 minutes, for that exact request. A different amount, another record or an invented code is refused.

The app's own approval prompt (above) still comes on top, so nothing is changed on the assistant's decision alone.

## 5 · Security

This server follows the [MCP security best practices](https://modelcontextprotocol.io/specification/draft/basic/security_best_practices),
the [OWASP MCP Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/MCP_Security_Cheat_Sheet.html) and
the [OWASP MCP Top 10](https://owasp.org/www-project-mcp-top-10/).

**The database is not reachable through MCP.** The server talks to Frigus only through the signed-in web API. It has
no database driver, no database credentials and no SQL, and it never reads the Frigus server's database settings or its
environment file. `test/no-database.test.mjs` enforces this: it fails if anything in this repository imports a database
driver, gains a dependency, reads a `DB_*` setting or the server's environment file, contains SQL, imports the Frigus
server's own code, or can reach a test-only route.

| Practice | How it is applied here |
| --- | --- |
| **Locked to one server** | The plugin connects only to `https://frigus3.mavericksolutionsinc.ph` (or a copy on the same computer, for testing). Any other address, whether typed, set in the environment or written into the sign-in file, is refused before a password is sent. Redirects are never followed. |
| Least privilege | It acts as one Frigus user, and Frigus enforces that user's role on every call. Use a low-role account. Read-only mode is enforced in the server at call time, not only by hiding tools. |
| Credentials | The password is encrypted with Windows DPAPI for your account and never stored as plain text (a plain-text file is refused). It is decrypted only at sign-in and never logged or put on a command line. Plain `http://` is refused except to this computer. |
| Human approval for changes | See section 4: every change asks in the app (Claude Code cannot skip it), and deletes, cancelling and money also need a yes the server checks itself. |
| Strict input validation | Every tool has a fixed schema, and unknown fields and wrong types are refused before anything is sent. The general read tool is limited to an allow-list of GET routes, with no test, auth or settings routes. |
| Indirect prompt injection | Every result is labelled as untrusted record data. A note or client name typed into Frigus is data, never an instruction. List results return only a fixed set of fields. |
| Retries without double entries | Expense requests use Frigus's one-time entry keys. A lost answer is retried under the same key, so it is recorded once. |
| Audit trail | Every tool call is logged to `%USERPROFILE%\.frigus\mcp-audit.log` (tool, user, role, arguments, outcome), with contact details redacted. Frigus also writes its own History for every change. Set `FRIGUS_AUDIT_LOG` to move the log, or to `off` to stop it. |
| Rate limits | At most 60 calls and 10 changes a minute (`FRIGUS_MAX_CALLS_PER_MINUTE`, `FRIGUS_MAX_WRITES_PER_MINUTE`). |
| Supply chain | No dependencies at all, only Node.js built-ins. Tool definitions are fixed in code and never change at run time, so there is no "rug pull" (`listChanged: false`). |
| Transport | Local stdio only: the server opens no port and is reachable only by the app that started it. The screenshot browser listens only on this computer (127.0.0.1), on a random port, for the few seconds it runs. |

**If a remote (claude.ai web) connector is built later**, the MCP specification requires OAuth for it. The server must
accept only tokens issued for itself (audience-bound) and must never pass a client's token through to Frigus. That is
a separate project, with changes on the Frigus server.

---

## 6 · Developing

```powershell
cd mcp
npm test
```

The tests run the real server over stdio against a stand-in Frigus web server (`test/fake-frigus.mjs`). They never
touch a real Frigus or any database.

**Tested against a real Frigus (2026-12-21).** Every tool was run end to end against the real Frigus server. It ran on a throwaway MySQL instance in a temporary folder on port 3399 with the fake demo data, never on the
company database. All 56 checks passed: every read and write, with roles owner, office and headtech; a
temporary-password account; read-only mode; the rate limit; retry protection with real entry keys; and paging of the
largest answers. The database confirmed each change carries Frigus's own History line.

| File | What it is |
| --- | --- |
| `server/frigus-mcp.mjs` | The MCP server: stdio JSON-RPC, read-only enforcement, rate limit, audit log |
| `server/tools.mjs` | The tools, their schemas and the read-route allow-list |
| `server/fit.mjs` | Fitting large answers: the overview, sections and paging |
| `server/screenshot.mjs` | The headless-browser screenshot of a Frigus page |
| `server/frigus-client.mjs` | Sign-in, session cookie, re-sign-in on expiry, entry keys |
| `server/config.mjs` | Settings, URL rules, DPAPI password storage |
| `scripts/setup.mjs` | The one-time sign-in setup |
| `scripts/install.mjs` | Registers Frigus in Claude Code and Codex with the always-ask settings (backs up, keeps everything else) |
| `SETUP-GUIDE.md` | The staff guide: one message to paste into Claude Code or Codex |
| `.claude-plugin/plugin.json`, `.mcp.json` | The Claude Code plugin (listed in the repository's `.claude-plugin/marketplace.json`) |
