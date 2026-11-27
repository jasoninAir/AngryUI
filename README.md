<p align="center">
  <img src="assets/logo.png" width="112" height="112" alt="AngryUI logo" />
</p>

<p align="center">
  <b>AngryUI</b> —— 基于 Antigravity 官方 <code>agy acp</code>（Agent Client Protocol）协议的本机单端口移动端遥控台
</p>

<p align="center">
  <a href="#english">English</a> · 简体中文
</p>

---

## 这是什么

把跑在你自己电脑上的 Antigravity CLI，变成手机上一个能真正用的遥控器。

AngryUI 直接讲 **ACP 协议**（JSON-RPC 2.0 over stdio），不是去猜 CLI 的输出、也不是包一层自己的提示词协议。所以：

- 模型、思考强度、执行模式、`/` 技能列表**全部来自协议元数据**，前端不硬编码任何枚举，CLI 升级后自动跟随；
- 思考链、工具调用、权限请求、上下文占用、每轮真实使用的模型，都是协议里的原生事件，界面如实呈现；
- 同一个载体机上可以并行开多个会话，每个会话一个独立 worker，互不干扰。

一个进程同时提供 REST API、WebSocket（`/ws`）与移动端优先的 React PWA（默认 `0.0.0.0:8787`）。网络层完全解耦：Tailscale、Caddy Basic Auth、Cloudflare Tunnel、FRP 想怎么接就怎么接，手机侧不需要代理。

> 本项目接替早期的 AngryUI（基于 Claude Code UI 的那套实现）。旧实现没有走 ACP 协议，只能靠解析文本猜状态，能力与准确度都很有限，因此被废弃。
>
> 仓库内的包名仍沿用 `agy_acp`（`@agy-acp/shared` / `@agy-acp/server` / `@agy-acp/web`），产品名是 AngryUI。

## 特性

| | |
| :-- | :-- |
| **协议原生** | 模型 / 思考等级 / 模式 / 技能列表来自 ACP 元数据；未知协议更新优雅降级为折叠只读块，不丢事件 |
| **多会话** | 每会话独立 worker + 独立历史；断线、切后台自动重连并按 `seq` 增量补流 |
| **过程可见** | 思考链与工具调用折叠成一行（如 `思考 · 8 个工具调用`），点开才展开 |
| **随时纠偏** | agent 生成中也能补话：「排队发送」等本轮结束后送达，「打断并发送」立刻中断当前轮并按新指令重来；等待审批时同样可用 |
| **权限可控** | 逐条审批卡片；另有「单会话免审批」与「所有会话免审批」两级总闸 |
| **额度面板** | 5 小时 / 每周窗口余额与重置倒计时，数据来自桌面端直连、CLI `statusLine` 无头采集或本地快照 |
| **一键复制** | 用户消息可一键复制（故障后重发）；回复默认复制 Markdown，可切换纯文本 `.txt` |
| **每轮模型 ID** | 服务端在每轮开始时记录当时的模型配置，直接标在回复文本下方 |
| **移动端优先** | 输入框内直接键入 `/` 与 `@` 唤起补全；底部控件在窄屏自动收成图标 |
| **悬浮输入区** | 输入区不铺满整列：浅灰胶囊在上（模型、强度、模式、额度），白色输入胶囊嵌在其内（附件 / 输入 / 发送）；随草稿向上增高，发送与排队按钮固定在右下角 |
| **多语言** | 英文 / 简体中文 / 繁体中文 / 西班牙语 / 日语 / 法语，选择会被记住 |
| **日间 / 夜间** | 跟随系统或手动指定，首帧前生效不闪屏 |
| **工作区检查器** | 只读 Git Diff、Artifacts 产物、项目目录树，全部可在手机上预览 |

## 快速开始

### 前置条件

1. Node.js `>= 20`（开发环境实测 `v26.13.1`）
2. 本机已安装并登录 Antigravity CLI（`agy acp --login`）

### 开发运行

```bash
npm install
npm run build
npm start
```

默认地址 `http://127.0.0.1:8787`；启动时会在终端打印所有网卡 IPv4 地址（局域网、Tailscale 等），手机直接用那个 IP 访问。

### 常驻部署（推荐）

`npm start` 只是前台调试入口。生产运行由 macOS `launchd`（Linux `systemd --user`）托管，用全局命令 `agy-acp` 管理：

```bash
npm install
npm run build
npx agy-acp install     # 或：cd packages/server && npm link && agy-acp install
```

`agy-acp install` 会写入 `~/Library/LaunchAgents/com.agy-acp.server.plist`（`RunAtLoad` + `KeepAlive`，开机自启、崩溃自愈）、注册服务并链接全局命令。

| 命令 | 作用 |
| :--- | :--- |
| `agy-acp install` | 安装 / 更新 launchd 服务并链接全局命令（幂等） |
| `agy-acp start` / `stop` / `restart` | 启停 / 重启服务 |
| `agy-acp status` | 服务状态、监听端口、健康检查 |
| `agy-acp logs [-f]` | 查看 / 跟踪服务日志 |
| `agy-acp build` | 重新构建 shared + server + web |
| `agy-acp auth:status` | 查看 Antigravity 凭证状态（钥匙串 / CLI 凭证文件） |
| `agy-acp auth:sync` | 从 macOS 钥匙串回写 Antigravity CLI 凭证文件 |

手动部署方式：

- **macOS (`launchd`)**：复制 [deploy/com.agy-acp.server.plist](deploy/com.agy-acp.server.plist) 到 `~/Library/LaunchAgents/`（替换 `YOUR_USER` 与 node 绝对路径），再 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.agy-acp.server.plist`
- **Linux (`systemd --user`)**：复制 [deploy/agy-acp.service](deploy/agy-acp.service) 到 `~/.config/systemd/user/`，然后 `systemctl --user enable --now agy-acp.service`

## 配置

配置文件位于 `~/.agy-acp/config.json`：

```json
{
  "server": {
    "host": "0.0.0.0",
    "port": 8787,
    "idleTimeoutMinutes": 30
  },
  "agy": {
    "binPath": "/Users/jason/.local/bin/agy",
    "proxyEnv": {
      "HTTP_PROXY": "http://127.0.0.1:7890",
      "HTTPS_PROXY": "http://127.0.0.1:7890",
      "NO_PROXY": "localhost,127.0.0.1"
    }
  }
}
```

`launchd` / `systemd` 启动的服务不会继承交互式终端的代理变量，需要把代理写进 `agy.proxyEnv`，它会被注入 `agy acp` 子进程。

前台进程另有命令行参数：`--host` / `--port` / `--config`，或环境变量 `AGY_ACP_HOST` / `AGY_ACP_PORT` / `AGY_ACP_CONFIG`。优先级：**CLI 参数 > 环境变量 > 配置文件 > 默认值**。

### 新会话默认配置（模型 / 思考等级 / 模式）

ACP 协议**不允许**在建会话时指定模型：`session/new` 只接受 `cwd` / `additionalDirectories` / `mcpServers` / `systemPrompt`。所以本项目在 `session/new` 之后**自动补一次 `session/set_config_option`**：

- 设置面板 →「新会话默认配置」→ 模型 / 思考等级 / 模式，每项留空 = 跟随 CLI 默认
- 存储在 `~/.agy-acp/config.json` 的 `sessionDefaults`，接口 `PATCH /api/settings`
- 服务端实现：`SessionManager.applySessionDefaults()`
- 已知协议行为：**切换模型会把思考等级重置**为该模型自身的默认档（实现上先换模型、稍后再设思考等级并重试一次）；**每个模型族只支持自己的档位**（如 `gemini-4-argon` 只有 low/medium/high）

### 免审批（`--dangerously-skip-permissions`）

`agy acp` 默认每条命令、每次改文件都要点一次审批。本项目提供两级控制：

| 层级 | 位置 | 作用范围 | 默认 |
| :--- | :--- | :--- | :--- |
| **单会话** | 输入框下方「免审批」开关 | 只对该会话生效（切换会重启该会话 worker，CLI 会恢复历史） | 关 |
| **总闸** | 设置面板 →「所有会话免审批」 | 所有新会话 | 关 |

开启后 ACP 不再发 `session/request_permission`，前端审批卡片自然不再出现。

> ⚠️ 免审批模式下 Agent 不会二次确认即可执行命令与改写文件。若实例通过公网暴露，请确保外层鉴权网关开启。

### 桌面端快捷键

只在**电脑浏览器**（主指针是鼠标 / 触控板）生效；手机浏览器的软键盘会吃掉修饰键，所以不注册监听。

`Mod` = macOS 的 `⌘`，其它平台的 `Ctrl`。

| 快捷键 | 作用 |
| :--- | :--- |
| `Mod+B` | 左抽屉 pin / unpin（窄屏时改为打开抽屉） |
| `Mod+I` | 右抽屉 pin / unpin（窄屏时改为打开抽屉） |
| `Mod+,` | 打开设置面板 |
| `Mod+Shift+H` | 直接打开设置面板的「快捷键」页 |
| `Mod+Shift+M` | 打开模型选择 |
| `Mod+Shift+E` | 打开思考强度选择（该模型不支持独立强度档时无动作） |
| `Mod+Shift+D` | 打开模式选择 |
| `Mod+Shift+L` | 打开限额面板并强制刷新 |

键位表集中在 `packages/web/src/lib/hotkeys.ts`，改一行即可换键；设置面板的「快捷键」页直接由这张表渲染。

### 设置面板的三个分支

设置面板不再是瀑布流，按用途分成三个分支：

| 分支 | 内容 |
| :--- | :--- |
| **通用** | 外观（主题）、语言、阅读宽度、声音提醒 |
| **智能体** | 新会话默认权限（模型 / 思考等级 / 模式）、无审查模式总闸、`agy` 路径、ACP 连接与能力（协议版本、Agent 版本、登录状态、活跃 worker、capabilities JSON） |
| **快捷键** | 桌面端快捷键一览（由键位表渲染，带平台对应的按键样式） |

## 账号额度查询

`agy acp` 协议本身不暴露账号额度（`usage_update` 只是单会话上下文占用）。额度来自 Antigravity 的真实配额通道，**无需保持桌面端开启**，按以下顺序回退：

1. **Antigravity 桌面端语言服务器直连**（桌面端在运行时可用）：`POST http://127.0.0.1:<httpPort>/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`，端口与 CSRF 取自 `~/.gemini/antigravity/daemon/hub_*.json`。
2. **CLI `statusLine` 契约无头采集**：通过隔离临时目录 + 伪终端（PTY）短暂拉起 `agy --settings <ephemeral-settings.json>`，等待 `statusLine` 传入真实 `quota` 桶（`remaining_fraction`、`reset_time`）后原子落盘到 `~/.agy-acp/statusline.json` 并立即结束进程组；不改动用户全局设置，不会在 `session/list` 留下会话残留。
3. **本地快照回退**：`~/.agy-acp/quota-snapshot.json`，面板标注「快照」与时间。
4. **CLI 账号 HTTP 接口兜底**：`POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`。这是 Code Assist 视角，**经常恒返回 100%**，仅在前述通道都不可用时作为最后兜底并提示用户。

- **返回结构**：按额度组（Gemini / Claude+GPT / Gemini 4 Argon）组织的 5 小时窗口与每周窗口余额。
- **凭证**：复用本机 Antigravity CLI 的 OAuth 凭证。CLI 新版已把凭证迁移进 **macOS 钥匙串**（service `gemini`、account `antigravity`），`QuotaService` 先读钥匙串，再回退到旧文件 `~/.gemini/antigravity-cli/antigravity-oauth-token`。凭证只在服务端读取，**不会**返回给浏览器，也不会写日志。
- **服务端缓存**：`GET /api/quota` 默认缓存 60 秒，`?refresh=1` 强制刷新。

## 凭证位置（Antigravity CLI 登录态）

CLI 新版把 OAuth 凭证写进了 **macOS 钥匙串**，并删除了旧文件。副作用是：**无头 `agy acp` 进程读不到钥匙串**（钥匙串条目只信任写入它的应用），它会回退去读旧文件 —— 文件没了就会变成 `You are not logged into Antigravity`，会话无法执行。

一次性处理办法：

```bash
# 1) 在你自己的终端里执行，macOS 弹窗后点「始终允许」
security find-generic-password -s gemini -a antigravity -w

# 2) 回写 CLI 凭证文件，让无头 agy acp 与额度查询都能读到
agy-acp auth:sync

# 3) 重启服务
agy-acp restart
```

> 第 1 步必须点「**始终允许**」：点「允许」只对那一次生效，CLI 下次刷新 token 会删掉旧文件。
>
> 服务端内置 `CredentialKeeper`（`packages/server/src/auth/credential.ts`）：每 5 分钟检查一次 CLI 凭证文件，缺失或过期就从钥匙串重新写回，所以做完第 1 步就不会再复发。

## 架构

```
packages/shared   @agy-acp/shared   领域事件 DomainEvent、WS 帧协议、REST DTO、纯函数快照归约器
packages/server   @agy-acp/server   ACP 单点协议适配、多会话 worker 池、增量补流、路径白名单、
                                   只读 Git Diff / Artifacts、额度查询、凭证保管
packages/web      @agy-acp/web      React 19 + Vite + Tailwind v4 + Zustand PWA
```

- **shared**：`applyDomainEventToSnapshot(snapshot, event)` 是无副作用的纯函数，前端本地补流与服务端回放共用同一套归约逻辑。
- **server**：每个会话一个 `agy acp` 子进程（独立 stdio JSON-RPC），事件经 `SessionEventHub` 的 `RingBuffer(2000)` 增量推送；路径访问一律 `realpath` 白名单校验。同一会话最多一条 `session/prompt` 在飞，agent 的 prompt 响应是唯一的轮次边界 —— 用户排队的新消息在当前轮结束后按 FIFO 依次发出，「打断」则先 `session/cancel` 再把新消息作为下一轮立刻送达。
- **web**：视觉层用 `index.css` 里的 `@theme` token 统一（canvas / surface / hairline / ink 三级 / 单一 accent），走「留白 + 发丝线 + 单一强调色」的极简语言；日间模式翻转同一套 token 并反转 slate 色阶，代码块与 Diff 面板在两种主题下都保持深色。

## 开发与测试

```bash
npm run typecheck   # 全仓库 TypeScript 类型检查
npm test            # Vitest 单元测试 + Mock ACP 集成测试
npm run dev:server  # 后端热重载
npm run dev:web     # 前端 Vite 开发模式（代理 /api 与 /ws 到 8787）
```

## 安全提示

AngryUI **默认不内置 Web 登录鉴权**。请仅在受信任的 Tailscale / 内网使用，或在前面挂 Caddy Basic Auth、Cloudflare Access 等外层鉴权网关再暴露到公网。路径访问有白名单保护，但命令执行能力依然跟随 Antigravity CLI 自身的权限模型。

## 许可

暂未附带开源许可证，保留所有权利。

---

## English

**AngryUI** turns the Antigravity CLI running on your own machine into a remote control you can actually use from your phone.

It speaks the official **Agent Client Protocol** (`agy acp`, JSON-RPC 2.0 over stdio) instead of guessing at CLI output, so models, thinking levels, execution modes and `/` skills all come from real protocol metadata — nothing is hard-coded on the frontend.

**What it does**

- One process serves the REST API, the WebSocket stream (`/ws`) and a mobile-first React PWA on `0.0.0.0:8787`; put it behind Tailscale, Caddy, Cloudflare Tunnel or FRP as you like.
- Multiple concurrent sessions, each with its own worker and history; reconnects resume the stream by sequence number.
- Thinking chains and tool calls collapse into one row; permission requests get a proper approval card.
- Keep steering while the agent works: queue a message to be delivered when the current turn ends, or interrupt the running turn and have your correction picked up immediately — both work while a tool approval is pending.
- Account quota panel (5-hour and weekly windows) sourced from the desktop language server, a headless CLI `statusLine` probe, or a local snapshot.
- Copy a sent message to resend it after a failure; copy a reply as Markdown or plain text; the model id used for that turn is shown under the reply.
- Six UI languages (English, 简体中文, 繁體中文, Español, 日本語, Français) and light / dark / follow-system themes.
- Read-only inspector for Git diffs, artifacts and the project tree.
- Desktop keyboard shortcuts (mouse/trackpad only): `Mod+B` / `Mod+I` toggle the left / right drawer, `Mod+,` opens settings, `Mod+Shift+H` jumps straight to the shortcut list, `Mod+Shift+M` / `E` / `D` open the model, thinking-level and mode pickers, `Mod+Shift+L` opens and refreshes the quota panel. `Mod` is `Cmd` on macOS and `Ctrl` elsewhere.
- The settings panel is split into three branches — general (appearance, language, reading width, sounds), agent (defaults, approval switch, `agy` path, ACP connection) and shortcuts.

**Requirements**: Node.js >= 20 and a logged-in Antigravity CLI (`agy acp --login`).

```bash
npm install
npm run build
npm start          # foreground
npx agy-acp install   # or: launchd / systemd --user service
```

Configuration lives in `~/.agy-acp/config.json` (server host/port, `agy` binary path, proxy env, quota settings).

**Security note**: there is no built-in web login. Run it on a trusted network only, or put an authenticating proxy in front of it.

Licensing: no license file yet; all rights reserved.
