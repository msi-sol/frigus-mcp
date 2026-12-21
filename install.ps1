# Frigus MCP - one-line installer for Windows (Claude Code and Codex).
#
#   irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex
#
# What it does, in order (and nothing else):
#   1. Checks Node.js 22 or newer. If it is missing or older, offers to install Node.js LTS with winget (asks first).
#   2. Downloads this repository's main branch as a ZIP from GitHub (no Git, no GitHub account) into
#      %USERPROFILE%\.frigus\frigus-mcp, replacing an older copy there. Your saved sign-in is kept.
#   3. Runs scripts\install.mjs: registers Frigus in Claude Code and Codex with the "always ask before a change" settings
#      (each settings file is backed up first; every other server and setting is kept).
#   4. Runs scripts\setup.mjs: you type your Frigus username and password HERE, hidden. The password is saved encrypted for
#      your Windows account only. It is never sent anywhere except to sign in to Frigus.
# Run it again any time to update.
#
# Installed Frigus from the Claude Code plugin marketplace instead? Then only save your sign-in (no second copy of the
# server is registered):   $env:FRIGUS_SIGNIN_ONLY='1'; irm https://raw.githubusercontent.com/msi-sol/frigus-mcp/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$Zip = if ($env:FRIGUS_MCP_ZIP) { $env:FRIGUS_MCP_ZIP } else { 'https://github.com/msi-sol/frigus-mcp/archive/refs/heads/main.zip' }
$Home_ = if ($env:FRIGUS_INSTALL_HOME) { $env:FRIGUS_INSTALL_HOME } else { $env:USERPROFILE }   # tests only
$Dir = Join-Path $Home_ '.frigus\frigus-mcp'
$CompanyUrl = 'https://frigus3.mavericksolutionsinc.ph'

function Say($text, $color = 'Gray') { Write-Host $text -ForegroundColor $color }
function Ask-YesNo($question) {
  $a = Read-Host "$question (Y/n)"
  return ($a -eq '' -or $a -match '^(y|yes|oo)$')
}

Say ''
Say 'Frigus for Claude and Codex - installer' 'Cyan'
Say ''

# -- 1. Node.js 22+ -------------------------------------------------------------------------------------------------
function Get-NodeMajor {
  try { $v = (& node --version) 2>$null; if ($v -match '^v(\d+)\.') { return [int]$Matches[1] } } catch { }
  return 0
}
$major = Get-NodeMajor
if ($major -lt 22) {
  if ($major -eq 0) { Say 'Node.js is not installed. Frigus needs Node.js 22 or newer.' 'Yellow' }
  else { Say "Node.js $major is installed, but Frigus needs 22 or newer." 'Yellow' }
  if ((Get-Command winget -ErrorAction SilentlyContinue) -and (Ask-YesNo 'Install Node.js LTS now with winget?')) {
    winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
    $major = Get-NodeMajor
  }
  if ($major -lt 22) {
    Say 'Please install Node.js LTS from https://nodejs.org, then open a NEW PowerShell window and paste the install line again.' 'Red'
    return
  }
}
Say "Node.js $major found." 'Green'

# -- 2. Download ----------------------------------------------------------------------------------------------------
$tmp = Join-Path ([IO.Path]::GetTempPath()) ('frigus-mcp-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory $tmp | Out-Null
try {
  Say 'Downloading Frigus for Claude and Codex...'
  $zipFile = Join-Path $tmp 'frigus-mcp.zip'
  if ($Zip -match '^https://') { Invoke-WebRequest $Zip -OutFile $zipFile -UseBasicParsing } else { Copy-Item $Zip $zipFile }
  Expand-Archive $zipFile -DestinationPath (Join-Path $tmp 'x') -Force
  $src = Get-ChildItem (Join-Path $tmp 'x') -Directory | Select-Object -First 1
  if (-not $src -or -not (Test-Path (Join-Path $src.FullName 'server\frigus-mcp.mjs'))) { throw 'The download does not look like the Frigus plugin.' }
  New-Item -ItemType Directory -Force (Split-Path $Dir) | Out-Null
  if (Test-Path $Dir) { Remove-Item -Recurse -Force $Dir }
  Move-Item $src.FullName $Dir
  Say "Installed in $Dir" 'Green'
} finally {
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
}

$SigninOnly = ($env:FRIGUS_SIGNIN_ONLY -eq '1')
if ($SigninOnly) { Say 'Sign-in only: Frigus is not registered again (the plugin marketplace already did that).' 'Yellow' }

# -- 3. Connect to Claude Code and Codex ----------------------------------------------------------------------------
Say ''
if (-not $SigninOnly) {
  $env:FRIGUS_FROM_INSTALLER = '1'
  & node (Join-Path $Dir 'scripts\install.mjs')
  Remove-Item Env:FRIGUS_FROM_INSTALLER -ErrorAction SilentlyContinue
  if ($LASTEXITCODE -ne 0) { Say 'Connecting to Claude Code / Codex failed (see above).' 'Red'; return }
}

# -- 4. Your Frigus sign-in -----------------------------------------------------------------------------------------
if ($env:FRIGUS_SKIP_SETUP -eq '1') { Say 'Sign-in step skipped (FRIGUS_SKIP_SETUP).' 'Yellow'; return }
Say ''
Say 'Now sign in to Frigus. Press Enter to accept the address in [brackets]. Your password is hidden as you type.' 'Cyan'
$env:FRIGUS_SETUP_URL = $CompanyUrl
for ($try = 1; $try -le 3; $try++) {
  & node (Join-Path $Dir 'scripts\setup.mjs')
  if ($LASTEXITCODE -eq 0) { break }
  if ($try -lt 3 -and -not (Ask-YesNo 'Try again?')) { break }
}
Remove-Item Env:FRIGUS_SETUP_URL -ErrorAction SilentlyContinue
if ($LASTEXITCODE -ne 0) { Say 'Sign-in was not saved. Run the install line again when ready.' 'Red'; return }

Say ''
Say 'Done! Restart Claude Code or Codex (or start a new chat), then ask for example:' 'Green'
Say '   "Using Frigus, show my ongoing projects."'
Say '   "Show me a screenshot of my Frigus dashboard."'
Say ''
