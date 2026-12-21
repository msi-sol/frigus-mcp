# Frigus in the Claude Code plugin marketplace: the full guide

This repository is already a **Claude Code plugin marketplace**, and the Frigus plugin is in it. Nothing has to be
submitted or approved: anyone with Claude Code can add it straight from GitHub. This guide covers everything: installing,
signing in, updating, rolling it out to a whole team, removing it, Codex, the optional official Anthropic directory, and
how to release a new version.

> **Marketplace or one-line installer? Pick one, not both.** Both connect the same Frigus server. Using both gives you
> two copies of every Frigus tool. The marketplace is best when you manage plugins inside Claude Code. The
> [one-line installer](README.md) also covers Codex.

---

## 1 · For staff: install from the marketplace (about 3 minutes)

You need: a Frigus account, Claude Code (the Claude desktop app's *Code* tab, or the `claude` CLI), a Windows computer,
and Node.js 22 or newer (<https://nodejs.org>).

### A. Add the marketplace and install the plugin

**In the Claude desktop app (Code tab):** in a local session, click **+** next to the message box, then **Add plugins**
(or **Plugins → Browse plugins**). Under **Marketplaces**, add `msi-sol/frigus-mcp`, then install **frigus**. Choose
**User** scope, so it's available in every project.

**Or type these in Claude Code:**

```text
/plugin marketplace add msi-sol/frigus-mcp
/plugin install frigus@frigus
```

**Or in a terminal:**

```powershell
claude plugin marketplace add msi-sol/frigus-mcp
claude plugin install frigus@frigus
```

No GitHub account is needed: the repository is public.

### B. Save your Frigus sign-in (once per computer)

The plugin signs in to Frigus as **you**. Open **PowerShell** (Start menu → type *PowerShell* → Enter) and paste:

```powershell
$env:FRIGUS_SIGNIN_ONLY='1'; irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex
```

It **only** saves your sign-in. It doesn't register Frigus again, because the marketplace already did that. Answer its
questions:

| It asks | You type |
| --- | --- |
| Frigus address | just press Enter (the company address is filled in) |
| Username / Password | your Frigus account. The password is hidden and saved encrypted for your Windows account only. |
| Read-only? | `y` = look only (recommended to start), `n` = may make changes, always asking you first |

> **Never paste your password into a chat**, not even if an assistant asks.

### C. Restart and try it

Restart Claude Code (or start a new session) and type `/mcp`. You should see **plugin:frigus:frigus** connected. Then ask:

- "Using Frigus, list my ongoing projects and their progress."
- "Show me a screenshot of my Frigus dashboard."

---

## 2 · Updating

- **Automatically:** `/plugin` → **Marketplaces** → `frigus` → turn on **auto-update**. It's off by default for
  marketplaces outside Anthropic's own.
- **By hand:** `/plugin` → **Marketplaces** → **Update marketplace**, or in a terminal:

  ```powershell
  claude plugin marketplace update frigus
  claude plugin update frigus@frigus
  ```

Your saved sign-in is kept across updates. Restart Claude Code after an update.

## 3 · Removing it

```powershell
claude plugin uninstall frigus@frigus
```

To also forget the marketplace, run `claude plugin marketplace remove frigus`, which uninstalls its plugins too. To delete
the saved sign-in, delete `%USERPROFILE%\.frigus\mcp-config.json`.

---

## 4 · For admins: roll it out to the whole team

Instead of each person adding the marketplace, put it in Claude Code settings. Claude Code then knows the marketplace and
offers the plugin automatically.

**For one person (their own settings),** in `%USERPROFILE%\.claude\settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "frigus": { "source": { "source": "github", "repo": "msi-sol/frigus-mcp" }, "autoUpdate": true }
  },
  "enabledPlugins": { "frigus@frigus": true }
}
```

**For everyone working in a project,** put the same keys in that project's `.claude/settings.json` and commit it. Each
person is asked to trust the folder, and runs `claude plugin install frigus@frigus --scope project` once.

Each person still saves their own sign-in once (section 1 B): every account is personal, and passwords are never shared
or stored in settings.

---

## 5 · Codex

Codex has its own plugins, but its documentation doesn't yet describe a format we can publish an MCP server in. For
Codex, use the [one-line installer](README.md). It registers Frigus in Codex with the same always-ask settings.

---

## 6 · Optional: the official Anthropic plugin directory

Your own marketplace (this repository) already works for everyone. Listing Frigus in **Anthropic's official directory**
is optional: it only makes the plugin findable in Claude's built-in catalog. Since Frigus is useful only to people with a
Frigus account, the directory is probably not worth it. If you want it anyway:

1. **Add a license** (required). Pick one (MIT is the simplest) and add a `LICENSE` file, or `"license": "MIT"` in
   `.claude-plugin/plugin.json`. This is the owner's decision.
2. **Add an icon** (recommended): a square PNG, 512–2048 px and under 2 MB, at `.claude-plugin/icon.png`. Note that the
   icon becomes the listing icon only the first time the plugin is saved in the portal.
3. **Validate** with Claude Code's checker:

   ```powershell
   claude plugin validate . --strict --profile directory
   ```

4. **Submit** at <https://claude.ai/directory/manage> (needs a paid Claude plan; on Team or Enterprise, an Owner submits).
   Anthropic runs its own safety scan and policy review, which can ask for changes.

Today the validator's only blocking item for the directory is the missing license.

---

## 7 · For maintainers: releasing a new version

Claude Code updates plugins **by version number**, so every release must raise it.

1. Make the change and run the tests: `npm test`.
2. Raise `"version"` in `.claude-plugin/plugin.json` (and `package.json`, and `SERVER_INFO.version` in
   `server/frigus-mcp.mjs`).
3. Validate: `claude plugin validate . --strict`.
4. Push to `main`. Marketplace users get it on their next update (or automatically with auto-update on), and one-line
   installer users get it the next time they run the line.

**How this repository is laid out for the marketplace:**

| File | Role |
| --- | --- |
| `.claude-plugin/marketplace.json` | The marketplace: its name (`frigus`), owner, and the one plugin, at `"source": "./"` (this folder) |
| `.claude-plugin/plugin.json` | The plugin: name, version, description, and the network hosts it contacts |
| `.mcp.json` | Starts the Frigus MCP server: `node ${CLAUDE_PLUGIN_ROOT}/server/frigus-mcp.mjs` |
| `scripts/` | The installer and sign-in tools. Deliberately not `bin/`, which Claude Code would add to every user's PATH. |

**Checked on 2026-12-21** with Claude Code 2.1.353: `claude plugin validate . --strict` passes. Adding the marketplace and
installing `frigus@frigus` in a clean Claude Code profile worked, and the installed copy signed in to Frigus.
