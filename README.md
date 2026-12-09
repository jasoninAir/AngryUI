<p align="center">
  <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/logo.png" width="112" height="112" alt="AngryUI logo" />
</p>

<p align="center">
  <b>AngryUI</b> — a 24/7 always-on remote control for the Antigravity CLI, built on the official <code>agy acp</code> (Agent Client Protocol). Runs on a fixed home device; drive it from your phone or your desktop browser.
</p>

<p align="center">
  <b>English</b> · <a href="https://github.com/jasoninAir/AngryUI/blob/main/README.zh-CN.md">简体中文</a>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/usecase.webp" alt="AngryUI in a desktop browser: a slim icon rail on the left, the agent conversation in the middle, and the inspector showing the project directory tree on the right" width="1000" />
</p>

<p align="center">
  <sub>One always-on machine &mdash; your phone and your desktop browser, driving the same agent.</sub>
</p>

---

## What is this

It turns the Antigravity CLI running on your own machine into a remote control that stays on 24/7 — driven with your thumbs from a phone, or with a mouse and keyboard from a desktop browser. Both talk to the same agent and the same sessions.

AngryUI speaks the **ACP protocol** (JSON-RPC 2.0 over stdio) directly, instead of guessing at CLI output or wrapping it in a proprietary prompt protocol. That means:

- Models, thinking levels, execution modes and the `/` skill list **all come from protocol metadata** — the frontend hard-codes no enums, so it follows CLI upgrades automatically;
- Thinking chains, tool calls, permission requests, context usage, inline images and the actual model used for each turn are native protocol events, rendered as-is;
- Multiple concurrent sessions can run on the same host, each with its own independent worker.

One process serves the REST API, the WebSocket (`/ws`) and a mobile-first React PWA (`0.0.0.0:8787` by default). The network layer is fully decoupled: Tailscale, Caddy Basic Auth, Cloudflare Tunnel or FRP — wire up whatever you like; the phone side needs no proxy.

> This project supersedes the earlier AngryUI (the implementation built on Claude Code UI). The old one did not speak ACP and could only parse text to guess state, which severely limited its capability and accuracy, so it was abandoned.
>
> Package names in the repo still use `agy_acp` (`@agy-acp/shared` / `@agy-acp/server` / `@agy-acp/web`); the product name is AngryUI.

## The setup it is built for

**One always-on machine. One URL. Your phone on the street and your laptop on the desk, talking to the same agent and the same sessions.**

```
┌───────────────────────────────┐        ┌────────────────────────────────┐
│  Always-on host (24/7)        │        │  Phone — mobile browser / PWA   │
│  • launchd / systemd --user   │        │  • install to the home screen   │
│  • starts on boot             │        │  • one-handed composer         │
│  • restarts itself on crash   │        │  • approval cards under thumb  │
│  • one agy acp worker/session │        └───────────────┬────────────────┘
└───────────────┬───────────────┘                        │
                │       LAN · Tailscale · Caddy ·          │
                │       Cloudflare Tunnel · FRP            │
                └────────────────┬────────────────────────┘
                                 ▼
                     ┌───────────────────────────┐
                     │  AngryUI on :8787         │
                     │  REST + WebSocket + PWA   │
                     │  one process, one port    │
                     └───────────────────────────┘
                                 ▲
                                 │  same URL, wider layout
                     ┌───────────┴───────────────┐
                     │  Desktop browser          │
                     │  • split view + icon rail │
                     │  • keyboard shortcuts     │
                     │  • diff in a wide pane    │
                     └───────────────────────────┘
```

| | |
| :-- | :-- |
| **Always on, fixed device** | The host is a box that never sleeps — a Mac mini, a Linux mini PC, a NAS, a VPS. `launchd` / `systemd --user` starts it on boot and restarts it if it dies, so the agent is there before you are. |
| **Reached from the phone** | The service listens on one port and nothing else. Put it behind Tailscale, Caddy Basic Auth, Cloudflare Tunnel or FRP — or just use the LAN address printed at startup. The phone needs no proxy and no app: open the URL, add it to the home screen, and it behaves like a native app. |
| **Same app on the desktop** | The same URL in a desktop browser gets the wide layout — pinned sidebar, a real diff pane, and `Mod`-based keyboard shortcuts. Nothing to install, nothing to configure separately. |
| **The server is the only long-lived thing** | Idle session workers are reaped after `server.idleTimeoutMinutes` (30 by default) to free memory, but the server process itself never exits on its own. `launchd` / `systemd` owns its uptime; you own the credentials. |

## Screenshots

| Mobile chat | Mobile approval |
| :-- | :-- |
| <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/screenshots/mobile-chat.png" alt="Mobile chat with the floating composer" width="300" /> | <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/screenshots/mobile-permission.png" alt="Permission approval card on mobile" width="300" /> |

## Features

| | |
| :-- | :-- |
| **Protocol-native** | Models / thinking levels / modes / skills come from ACP metadata; unknown protocol updates degrade gracefully into collapsed read-only blocks without dropping events |
| **Inline images** | Images the agent emits arrive as native ACP content blocks and render inline in the reply — base64 payloads, `resource_link` and `resource` image URIs all work. Local paths are served through a path-guarded asset endpoint instead of being handed to the browser |
| **Rich Markdown** | GitHub-flavoured Markdown with tables, task lists, strikethrough, syntax-highlighted code, KaTeX math and Mermaid diagrams — the agent's own output goes through the same renderer |
| **GitHub-style alerts** | `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]` and `> [!CAUTION]` blockquotes render as coloured callouts with icons, the way GitHub does it |
| **Zoomable media** | Tap any image, attachment or Mermaid diagram for a full-screen lightbox: zoom from 0.5× to 4×, reset, rotate, and `+` / `-` / `0` / `Esc` shortcuts |
| **PDF preview** | A PDF in the directory tree or the artifacts panel opens in a page-by-page viewer: zoom, turn the page, and the file name and size stay in the same header as every other preview. The renderer is fetched on demand, so nothing extra is downloaded until a PDF is actually opened |
| **Binary preview** | Images in the project directory tree open in the zoom lightbox instead of being rejected as unreadable text |
| **Multi-session** | Per-session worker + independent history; reconnects and backgrounding auto-resume and back-fill the stream by `seq` |
| **Visible process** | Thinking chains and tool calls collapse into one row (e.g. `Thinking · 8 tool calls`), expanded on tap |
| **Steer at any time** | You can add messages while the agent is generating: "Queue send" delivers after the current turn ends, "Interrupt and send" cancels the current turn immediately and restarts with the new instruction; both work while an approval is pending |
| **Controllable permissions** | Per-item approval cards, plus two global switches ("Skip approval for this session" / "Skip approval for all sessions") |
| **Quota panel** | 5-hour / weekly window balances and reset countdowns, sourced from a direct desktop connection, a headless CLI `statusLine` probe, or a local snapshot |
| **One-tap copy** | User messages can be copied in one tap (to resend after a failure); replies copy as Markdown by default, with a plain-text `.txt` toggle |
| **Per-turn model ID** | The server records the model configuration in effect at the start of each turn and shows it directly under the reply |
| **Mobile-first** | Type `/` and `@` inside the composer to trigger completions; bottom controls collapse to icons on narrow screens |
| **Installable PWA** | Add to the home screen on iOS / Android and it launches standalone, with an icon, no browser chrome and no address bar |
| **Floating composer** | The input area does not fill the column: a light-grey capsule on top (model, intensity, mode, quota) holds a white input capsule (attachments / input / send); it grows upward with the draft while send and queue buttons stay pinned bottom-right |
| **Six languages** | English / 简体中文 / 繁體中文 / Español / 日本語 / Français, and the choice is remembered |
| **Light / dark** | Follows the system or is set manually, applied before the first frame so there is no flash |
| **Workspace inspector** | Read-only Git diffs, artifact outputs and the project directory tree, all previewable on your phone |

### Rich output

The reply pane is a full Markdown renderer, so whatever the agent writes arrives formatted instead of as a wall of plain text.

| | |
| :-- | :-- |
| **GitHub-flavoured Markdown** | Tables, task lists, strikethrough and autolinks |
| **Code** | Fenced blocks with syntax highlighting and a copy button |
| **Math** | `$inline$` and `$$block$$` rendered by KaTeX |
| **Diagrams** | A fenced block tagged `mermaid` becomes a real diagram, and opens in the zoom lightbox |
| **Alerts** | The five GitHub callouts — `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]`, `> [!CAUTION]` — render as coloured blocks with an icon |

Images work in both directions: an image the agent attaches to its reply is rendered inline, and a relative path in the Markdown resolves against the session's workspace. Tap either one to open the lightbox, where the zoom runs from 0.5× to 4× and `+` / `-` / `0` / `Esc` drive it from the keyboard.

## Quick start

### Prerequisites

1. Node.js `>= 20` (developed against `v26.13.1`)
2. The Antigravity CLI installed and logged in on this machine (`agy acp --login`)

### Install from npm (recommended)

Install globally from npm and register the background service in one line:

```bash
npm install -g angryui && agy-acp install
```

Update or uninstall later:

```bash
npm update -g angryui && agy-acp restart
agy-acp uninstall && npm uninstall -g angryui
```

### Install from source with one command

The script clones the source, installs the dependencies, builds once, links the
project as a **global package** so `agy-acp` works in any directory, and
registers the background service:

```bash
curl -fsSL https://raw.githubusercontent.com/jasoninAir/AngryUI/main/install.sh | bash
```

It installs into `~/.agy-acp/app` (override with `--dir <path>`) and keeps your
settings in `~/.agy-acp/config.json`. Add `--no-service` to install the command
without registering the background service.

To remove it again — the service, the global command and the source — run:

```bash
bash ~/.agy-acp/app/uninstall.sh
```

Your settings are kept; add `--purge` to delete them as well.

### Run in development

```bash
npm install
npm run build
npm start
```

The default address is `http://127.0.0.1:8787`; on startup it prints every IPv4 address of the machine (LAN, Tailscale, etc.) so you can open that IP from your phone.

### Long-running deployment (recommended for a 24/7 host)

`npm start` is only the foreground debugging entry point. In production the process is supervised by macOS `launchd`, Linux `systemd --user` or Windows Task Scheduler, managed through the same global `agy-acp` command on all three:

```bash
npm install
npm run build
npx agy-acp install     # or: cd packages/server && npm link && agy-acp install
```

`agy-acp install` picks the supervisor for the platform, writes its definition and registers it so it starts on boot and restarts on crash:

- **macOS**: `~/Library/LaunchAgents/com.agy-acp.server.plist` (`RunAtLoad` + `KeepAlive`)
- **Linux**: `~/.config/systemd/user/agy-acp.service` (`Restart=always`, `WantedBy=default.target`)
- **Windows**: a per-user Scheduled Task named `agy-acp` (logon trigger, `ExecutionTimeLimit=PT0S`, `RestartOnFailure`, no administrator rights, no `.vbs`)

It then links the global command. Run `agy-acp doctor` afterwards to check dependencies, credentials, service state, firewall and proxy in one screen.

> This is the shape you want for a machine that stays plugged in: the service comes back on its own after a reboot or a crash, so the only thing you have to do from the phone is open the URL.

| Command | Purpose |
| :--- | :--- |
| `agy-acp install` | Install / update the background service and link the global command (idempotent) |
| `agy-acp uninstall` | Stop and remove the background service |
| `agy-acp start` / `stop` / `restart` | Start / stop / restart the service |
| `agy-acp status` | Service status, listening port, health check (`linger` state on Linux) |
| `agy-acp logs [-f]` | View / follow service logs (`journalctl` on Linux, `~\.agy-acp\logs\agy-acp.log` on Windows) |
| `agy-acp doctor` | Check dependencies, credentials, service, network and proxy |
| `agy-acp build` | Rebuild shared + server + web |
| `agy-acp auth:status` | Show Antigravity credential status (OS secret store / CLI credential file) |
| `agy-acp auth:sync` | Write Antigravity CLI credentials back from the OS secret store (macOS / Linux) |

### Linux notes

- **Keep the service alive after logout.** `systemd --user` stops a user's units when their last session ends, which on a headless server means the console dies with your SSH session. Run this once:
  ```bash
  loginctl enable-linger $USER
  ```
  `agy-acp install` and `agy-acp doctor` both report whether lingering is enabled.
- **Node installed by a version manager** (nvm, fnm, volta, mise) is fine: `agy-acp install` writes the absolute path of the `node` that installed it into the unit, and puts that directory on the service `PATH`. If you switch Node versions later, re-run `agy-acp install`.
- **Containers / WSL1 / minimal images** have no `systemd --user`. Use `npm start` there; the console degrades gracefully without `lsof` or `python3` (port diagnostics report "port in use", and the quota panel falls back to the local snapshot).
- **Firewall**: if `ufw` or `firewalld` is active, allow the port (`sudo ufw allow 8787/tcp`). `agy-acp doctor` says so when it detects one.

Manual deployment (without the CLI):

- **macOS (`launchd`)**: copy [deploy/com.agy-acp.server.plist](https://github.com/jasoninAir/AngryUI/blob/main/deploy/com.agy-acp.server.plist) to `~/Library/LaunchAgents/`, replacing `YOUR_USER` with your home directory and `YOUR_REPO_ROOT` with this repo's absolute path, then `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.agy-acp.server.plist`
- **Linux (`systemd --user`)**: copy [deploy/agy-acp.service](https://github.com/jasoninAir/AngryUI/blob/main/deploy/agy-acp.service) to `~/.config/systemd/user/`, replacing `YOUR_REPO_ROOT` with this repo's absolute path, then `systemctl --user enable --now agy-acp.service`
- **Windows (optional service)**: [deploy/windows/agy-acp.winsw.xml](https://github.com/jasoninAir/AngryUI/blob/main/deploy/windows/agy-acp.winsw.xml) is a WinSW descriptor and [deploy/windows/install-service.ps1](https://github.com/jasoninAir/AngryUI/blob/main/deploy/windows/install-service.ps1) fills in the placeholders and installs it. This path needs administrator rights and a dedicated service account — the script refuses `LocalSystem`.

### Windows notes

- **Install**: `agy-acp install` registers a **per-user Scheduled Task** named `agy-acp` — no administrator rights, no service account, no `.vbs`. The task starts at logon, has no 72-hour execution limit, keeps running on battery and restarts after a crash. `agy-acp status` shows which supervisor is in use; `agy-acp uninstall` removes it again.
- **Where the log is**: Task Scheduler starts the console without a terminal, so the server writes its own log and pid file — `~\.agy-acp\logs\agy-acp.log` (10 MB per file, three files rotated) and `~\.agy-acp\server.pid`. `agy-acp logs [-f]` reads and follows that file; `npm start` in the foreground writes no file.
- **No console window at logon**: the task action is `conhost.exe powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "…"`. Wrapping PowerShell in `conhost` matters on Windows 11 24H2 and newer, where the default-terminal handoff ignores `-WindowStyle Hidden` and flashes a window.
- **Other install modes**:
  - `--mode startup` writes `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\agy-acp` and starts the console through a small hidden launcher. Use it when a GPO blocks `schtasks` — `agy-acp install` falls back to it automatically when the task registration is denied.
  - `--mode service` prints the command for the optional WinSW service described above.
- **Node installed by a version manager** (nvm-windows, fnm, Volta) is fine: the task records the absolute path of a stable `node.exe` (`NVM_SYMLINK`, `%ProgramFiles%\nodejs`, the Volta shim or the fnm default alias). Re-run `agy-acp install` after switching Node versions.
- **Long paths**: paths beyond 260 characters need long-path support. `agy-acp doctor` reports the `LongPathsEnabled` registry value and the command to enable it (administrator PowerShell):
  ```powershell
  reg add HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f
  ```
- **Firewall**: Windows blocks inbound connections that have no rule. Allow the port on the **private** profile only:
  ```powershell
  netsh advfirewall firewall add rule name="agy-acp" dir=in action=allow protocol=TCP localport=8787 profile=private
  ```
  `agy-acp doctor` prints this exact command when no rule exists.
- **Credentials**: the Antigravity CLI keeps its OAuth token in the **Windows Credential Manager** (entry `gemini:antigravity`). The server reads that entry through `CredReadW` — a small PowerShell shim, the secret never reaches a command line or a log — and mirrors it into `~\.gemini\antigravity-cli\antigravity-oauth-token`, which is what the headless `agy acp` worker reads. If a policy locks PowerShell down to Constrained Language mode, that read is skipped and the token file is used on its own; run `agy acp --login` once in your own terminal after such a policy change.
- **Quota panel**: the live quota probe needs a pseudo-terminal. On Windows it creates one with ConPTY (`CreatePseudoConsole`), so the panel shows a live reading like on macOS and Linux. On Windows 10 1808 and older — and where a policy forbids the PowerShell shim it needs — the probe is skipped and the panel falls back to the last known payload.
- **WSL2**: with `networkingMode=mirrored` in `%UserProfile%\.wslconfig` (Windows 11 22H2 and newer), WSL2 shares the Windows network and reaches the console at `http://localhost:8787`. Without it, forward the port from the Windows host into WSL2:
  ```powershell
  netsh interface portproxy add v4tov4 listenport=8787 listenaddress=0.0.0.0 connectport=8787 connectaddress=<windows-ip>
  ```
  and allow that port in the firewall on the private profile.

## Configuration

The config file lives at `~/.agy-acp/config.json`:

```json
{
  "server": {
    "host": "0.0.0.0",
    "port": 8787,
    "idleTimeoutMinutes": 30
  },
  "agy": {
    "binPath": "agy",
    "proxyEnv": {
      "HTTP_PROXY": "http://127.0.0.1:7890",
      "HTTPS_PROXY": "http://127.0.0.1:7890",
      "NO_PROXY": "localhost,127.0.0.1"
    }
  }
}
```

A service started by `launchd` / `systemd` does not inherit the interactive shell's proxy variables, so put the proxy settings into `agy.proxyEnv`; they are injected into the `agy acp` child process.

The foreground process additionally accepts `--host` / `--port` / `--config`, or the environment variables `AGY_ACP_HOST` / `AGY_ACP_PORT` / `AGY_ACP_CONFIG`. Precedence: **CLI flags > environment variables > config file > defaults**.

### Default configuration for new sessions (model / thinking level / mode)

The ACP protocol **does not allow** choosing the model when creating a session: `session/new` only accepts `cwd` / `additionalDirectories` / `mcpServers` / `systemPrompt`. So this project automatically issues one `session/set_config_option` call after `session/new`:

- Settings panel → "New session defaults" → model / thinking level / mode; leaving an item empty means "follow the CLI default"
- Stored under `sessionDefaults` in `~/.agy-acp/config.json`, via `PATCH /api/settings`
- Server implementation: `SessionManager.applySessionDefaults()`
- Known protocol behaviour: **switching the model resets the thinking level** to that model's own default tier (implemented by switching the model first and setting the thinking level shortly after, with one retry); **each model family supports only its own tiers** (e.g. `gemini-4-argon` has only low/medium/high)

### Skip approval (`--dangerously-skip-permissions`)

`agy acp` asks for an approval on every command and every file write by default. This project provides two levels of control:

| Level | Where | Scope | Default |
| :--- | :--- | :--- | :--- |
| **Per session** | "Skip approval" toggle below the composer | Applies to that session only (toggling it restarts the session worker; the CLI restores history) | Off |
| **Global** | Settings panel → "Skip approval for all sessions" | All new sessions | Off |

Once enabled, ACP no longer sends `session/request_permission`, and the approval cards naturally stop appearing in the UI.

> ⚠️ In skip-approval mode the agent executes commands and rewrites files without a second confirmation. If the instance is exposed to the public internet, make sure an authenticating gateway is in front of it.

### Desktop shortcuts

These only apply in a **desktop browser** (primary pointer is a mouse / trackpad); mobile browsers' soft keyboards swallow modifier keys, so no listeners are registered there.

`Mod` = `⌘` on macOS, `Ctrl` elsewhere.

| Shortcut | Action |
| :--- | :--- |
| `Mod+B` | Pin / unpin the left drawer (opens it on narrow screens) |
| `Mod+I` | Pin / unpin the right drawer (opens it on narrow screens) |
| `Mod+,` | Open the settings panel |
| `Mod+Shift+H` | Jump straight to the "Shortcuts" page of the settings panel |
| `Mod+Shift+M` | Open the model picker |
| `Mod+Shift+E` | Open the thinking-level picker (no action if the model has no separate tier) |
| `Mod+Shift+D` | Open the mode picker |
| `Mod+Shift+L` | Open the quota panel and force a refresh |

The key map is centralised in `packages/web/src/lib/hotkeys.ts`, so changing a binding is a one-line edit; the "Shortcuts" page of the settings panel renders directly from that table.

On Windows, `Ctrl` combinations are also browser bindings: Chrome and Edge claim `Ctrl+B` (bookmarks bar), `Ctrl+,` (browser settings) and `Ctrl+Shift+M` / `Ctrl+Shift+D` / `Ctrl+Shift+H` / `Ctrl+Shift+E` (profile switcher, bookmark all tabs, home, search tabs). In a normal tab the browser handles those before the page sees them; in an **installed PWA window** — no tab strip, no browser chrome — they are delivered to the page. Install the app as a PWA on Windows if a shortcut does not fire.

### The three branches of the settings panel

The settings panel is no longer a waterfall; it is split into three branches by purpose:

| Branch | Contents |
| :--- | :--- |
| **General** | Appearance (theme), language, reading width, sound notifications |
| **Agent** | Default permissions for new sessions (model / thinking level / mode), global no-review switch, `agy` path, ACP connection and capabilities (protocol version, agent version, login status, active workers, capabilities JSON) |
| **Shortcuts** | A table of desktop shortcuts (rendered from the key map, with platform-specific key styling) |

## Account quota

The `agy acp` protocol itself does not expose account quota (`usage_update` is only per-session context usage). Quota comes from Antigravity's real quota channel, **without needing the desktop app running**, falling back in this order:

1. **Direct connection to the Antigravity desktop language server** (when the desktop app is running): `POST http://127.0.0.1:<httpPort>/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, with the port and CSRF token taken from `~/.gemini/antigravity/daemon/hub_*.json`.
2. **Headless collection via the CLI `statusLine` contract**: briefly launch `agy --settings <ephemeral-settings.json>` in an isolated temp directory with a pseudo-terminal (PTY), wait for `statusLine` to deliver a real `quota` bucket (`remaining_fraction`, `reset_time`), then atomically persist it to `~/.agy-acp/statusline.json` and immediately kill the process group; it does not modify your global settings and leaves no session residue in `session/list`.
3. **Local snapshot fallback**: `~/.agy-acp/quota-snapshot.json`, labelled "snapshot" with its timestamp in the panel.
4. **CLI account HTTP endpoint as a last resort**: `POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`. This is the Code Assist view and **often returns a constant 100%**; it is only used when all the above are unavailable, with a user-facing hint.

- **Response shape**: 5-hour and weekly window balances, grouped by quota group (Gemini / Claude+GPT / Gemini 4 Argon).
- **Credentials**: reuses the local Antigravity CLI's OAuth credentials. Newer CLI versions have moved them into the **macOS keychain** (service `gemini`, account `antigravity`); `QuotaService` reads the keychain first and falls back to the old file `~/.gemini/antigravity-cli/antigravity-oauth-token`. Credentials are only read on the server, are **never** returned to the browser and are **never** logged.
- **Server cache**: `GET /api/quota` caches for 60 seconds by default; `?refresh=1` forces a refresh.

## Credential location (Antigravity CLI login state)

Newer CLI versions write the OAuth credentials into the **macOS keychain** and delete the old file. The side effect: a **headless `agy acp` process cannot read the keychain** (keychain entries only trust the app that wrote them), so it falls back to the old file — and since that file is gone, you get `You are not logged into Antigravity` and sessions cannot execute.

One-time fix:

```bash
# 1) Run this in your own terminal and click "Always Allow" in the macOS prompt
security find-generic-password -s gemini -a antigravity -w

# 2) Write the credentials back to the CLI credential file so headless agy acp and quota queries can read them
agy-acp auth:sync

# 3) Restart the service
agy-acp restart
```

> Step 1 must use "**Always Allow**": "Allow" only applies to that single use, and the CLI deletes the old file the next time it refreshes the token.
>
> The server ships a `CredentialKeeper` (`packages/server/src/auth/credential.ts`): every 5 minutes it checks the CLI credential file and, if it is missing or expired, writes it back from the keychain — so this never happens again after step 1.

On Windows the same idea applies to the **Windows Credential Manager**: the CLI stores the token as `gemini:antigravity`, the server reads that entry through `CredReadW` and mirrors it into the CLI token file with the same `CredentialKeeper`. There is no "Always Allow" prompt to click — if the server reports that the credential is unreadable (a Constrained Language policy blocks the PowerShell shim), run `agy acp --login` once in your own terminal and restart the service.

## Architecture

```
packages/shared   @agy-acp/shared   Domain events, WS frame protocol, REST DTOs, pure snapshot reducer
packages/server   @agy-acp/server   Single-point ACP adapter, multi-session worker pool, incremental
                                   back-fill, path allowlist, read-only Git diff / artifacts,
                                   quota queries, credential custody
packages/web      @agy-acp/web      React 19 + Vite + Tailwind v4 + Zustand PWA
```

- **shared**: `applyDomainEventToSnapshot(snapshot, event)` is a side-effect-free pure function, so the frontend's local stream reducer and the server's replay share the same logic.
- **server**: each session gets its own `agy acp` child process (independent stdio JSON-RPC); events are pushed incrementally through a `SessionEventHub` backed by a `RingBuffer(2000)`; all path access is validated through a `realpath` allowlist. At most one `session/prompt` is in flight per session — the agent's prompt response is the only turn boundary, so a queued user message is sent FIFO after the current turn ends, while "interrupt" issues `session/cancel` first and delivers the new message immediately as the next turn.
- **web**: the visual layer is unified by `@theme` tokens in `index.css` (canvas / surface / hairline / three ink levels / a single accent), following a minimal "whitespace + hairline + one accent" language; the light theme flips the same tokens and inverts the slate scale, and code blocks and diff panels stay dark in both themes.

## Browser support

The UI is a modern PWA and uses the platform where it pays off: the Popover API for menus, CSS container queries for the responsive layout, native `<dialog>` for focus-trapped modals, and `content-visibility` for long session lists.

| Browser | Minimum |
| :-- | :-- |
| Safari (iOS / macOS) | 17 |
| Chrome / Edge | 114 |
| Firefox | 125 |

Older browsers still load and chat, but some overlays fall back to a simplified behaviour. Everything else — ACP sessions, streaming, approvals, quota — is unaffected.

## Development and testing

```bash
npm run typecheck   # TypeScript typecheck across the whole repo
npm test            # Vitest unit tests + mock ACP integration tests
npm run dev:server  # Backend with hot reload
npm run dev:web     # Frontend Vite dev server (proxies /api and /ws to 8787)
```

## Security note

AngryUI **does not ship with built-in web login authentication** by default. Use it only on a trusted Tailscale / LAN, or put an authenticating gateway such as Caddy Basic Auth or Cloudflare Access in front of it before exposing it to the public internet. Path access is protected by an allowlist, but the ability to execute commands still follows the Antigravity CLI's own permission model.

## License

No open-source license is attached yet; all rights reserved.
