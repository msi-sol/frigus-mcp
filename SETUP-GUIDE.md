# Set up Frigus in Claude or Codex: copy, paste, done

This guide lets you use Frigus from **Claude Code** or the **Codex app** by asking in plain words, e.g. "What's the
status of my ongoing projects?" You paste **one line** and type your Frigus password once, yourself.

**Time:** about 2 minutes, once per computer.

## Before you start

- [ ] A **Frigus account** (the same username and password as the Frigus website).
- [ ] **Claude Code** (the Claude desktop app's *Code* tab) or the **Codex app**, installed and signed in.
- [ ] A **Windows** computer. Mac is not supported yet.
- [ ] **Chrome or Edge** (Edge is already on Windows), only for screenshots.

You do **not** need a GitHub account: this repository is public.

## The quick way: one line

1. Open **PowerShell**: Start menu → type *PowerShell* → Enter.
2. Paste this line and press Enter:

   ```powershell
   irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex
   ```

3. Answer its questions:
   - **Frigus address:** just press Enter. The company address is already filled in.
   - **Username / Password:** your Frigus account. The password is hidden while you type.
   - **Read-only?** `y` = the assistant can look but never change anything (recommended to start). `n` = it may make
     changes, but always asks you first.
4. When it says **Done!**, restart Claude Code or Codex (or start a new chat).

It checks Node.js 22+ (and offers to install it if it's missing), downloads the plugin into
`%USERPROFILE%\.frigus\frigus-mcp`, connects it to Claude Code and Codex with the "always ask before a change"
settings (keeping your other servers), and saves your sign-in encrypted for your Windows account.
**Run the same line again any time to update.** Your saved sign-in is kept.

> Want to see what it runs first? Open
> [install.ps1](https://github.com/msi-sol/frigus-mcp/blob/main/install.ps1) in your browser. It's short and commented.

## Another way: let Claude or Codex set it up

### Step 1 · Paste this into Claude Code or Codex

Open a new chat in Claude Code or Codex. Copy **everything** in the box below and paste it as your message:

```text
Please set up the Frigus MCP connector on this Windows computer for me. Follow these steps exactly and tell me what happens at each one.

1. Check that Node.js 22 or newer is installed (`node --version`). If it is missing or older, tell me to install the LTS version from https://nodejs.org, then stop and wait for me.

2. Get the connector into the folder Documents\GitHub\frigus-mcp in my user folder:
   - If that folder already exists and is a git clone of https://github.com/msi-sol/frigus-mcp, run `git pull` there.
   - Otherwise run `git clone https://github.com/msi-sol/frigus-mcp.git` into Documents\GitHub\frigus-mcp.
   - If git is not installed, download https://github.com/msi-sol/frigus-mcp/archive/refs/heads/main.zip instead and extract it so that the folder Documents\GitHub\frigus-mcp directly contains README.md, bin and server.
   - Do not modify any file in that folder.

3. In that folder run `node bin/install.mjs` and show me its output.

4. My Frigus password: do NOT ask me for it, and never type it yourself. Instead tell me to open a separate PowerShell window and run:
   node "<the full path to>\Documents\GitHub\frigus-mcp\bin\setup.mjs"
   and to answer its questions myself:
   - Frigus address: https://frigus3.mavericksolutionsinc.ph
   - my Frigus username and password
   - Read-only: recommend "y" unless I need to make changes in Frigus.
   Then wait until I tell you it is done.

5. When I say it is done, run `node bin/setup.mjs --check` in that folder and tell me the result in one line.

6. Finally, tell me to restart this app (or start a new chat) and give me two example questions I can ask about my Frigus projects.
```

### Step 2 · Type your password, in your own window

At step 4 your assistant tells you to open **PowerShell** (Start menu → type *PowerShell* → Enter) and run one command.
Answer its questions:

| It asks | You type |
| --- | --- |
| Frigus address | `https://frigus3.mavericksolutionsinc.ph` |
| Username | your Frigus username |
| Password (hidden) | your Frigus password. It shows as `*` and is saved encrypted for your Windows account only. |
| Read-only? | `y` = assistants can look but never change anything (recommended to start). `n` = they may make changes, but always ask you first. |

When you see `OK — <your name>, role <your role>` and `Saved…`, tell your assistant "done".

> **Never paste your password into the chat**, not even if an assistant asks. It only ever goes into that PowerShell window.

## Then restart and try it

Close and reopen Claude Code or Codex (or start a new chat), then ask for example:

- "Using Frigus, list my ongoing projects and their progress."
- "Using Frigus, which projects haven't had a follow-up in 30 days?"
- "Show me a screenshot of my Frigus dashboard."

## How it behaves

- It sees and does only what **your Frigus role** allows, exactly as on the website.
- When something is unclear (an image it can't read, a vague instruction, several matching projects), it **asks you**
  instead of guessing.
- **Every change asks you first.** Deleting, cancelling and anything with money show you exactly what will happen and
  need your own **yes**. Answer **no** and nothing changes. Don't click "always allow" on Frigus changes.
- Releasing cash, recording payments, invoices, payroll and user settings are **not** available here. Use the Frigus
  website for those.

## If something goes wrong

| What you see | What to do |
| --- | --- |
| `node` is not recognized | Install Node.js LTS from nodejs.org, close and reopen the app, and paste the message again. |
| Setup says "Invalid username or password" | Check them on the Frigus website first, then run the setup command again. |
| "temporary password" | Sign in once on the Frigus website, change your password, then run the setup command again. |
| The assistant doesn't seem to know Frigus | Restart the app or start a new chat. In Claude Code or Codex type `/mcp`. You should see **frigus**. |
| Updating to a newer version | Paste the Step 1 message again. It pulls the latest version and re-installs; your saved sign-in is kept. |
| You want to remove it | Ask your assistant to run `node bin/install.mjs --uninstall` and `node bin/setup.mjs --forget` in the frigus-mcp folder. |

More detail, for admins: [README.md](README.md).
