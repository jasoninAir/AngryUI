<p align="center">
  <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/logo.png" width="112" height="112" alt="AngryUI logo" />
</p>

<p align="center">
  <b>AngryUI</b> —— 基于 Antigravity 官方 <code>agy acp</code>（Agent Client Protocol）协议的 7×24 常驻遥控台。跑在一台固定设备上，手机与桌面浏览器都能接管。
</p>

<p align="center">
  <a href="https://github.com/jasoninAir/AngryUI/blob/main/README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/usecase.webp" alt="AngryUI 桌面浏览器视图：左侧图标栏、中间 Agent 对话、右侧检查器显示项目目录树" width="1000" />
</p>

<p align="center">
  <sub>一台常开的机器 &mdash; 手机与桌面浏览器，接管的是同一个 Agent。</sub>
</p>

---

## 这是什么

把跑在你自己机器上的 Antigravity CLI，变成一个 7×24 常驻、随时能接管的遥控器 —— 手机上用手指，桌前用浏览器，接的都是同一个 Agent。

AngryUI 直接讲 **ACP 协议**（JSON-RPC 2.0 over stdio），不是去猜 CLI 的输出、也不是包一层自己的提示词协议。所以：

- 模型、思考强度、执行模式、`/` 技能列表**全部来自协议元数据**，前端不硬编码任何枚举，CLI 升级后自动跟随；
- 思考链、工具调用、权限请求、上下文占用、内联图片、每轮真实使用的模型，都是协议里的原生事件，界面如实呈现；
- 同一个载体机上可以并行开多个会话，每个会话一个独立 worker，互不干扰。

一个进程同时提供 REST API、WebSocket（`/ws`）与移动端优先的 React PWA（默认 `0.0.0.0:8787`）。网络层完全解耦：Tailscale、Caddy Basic Auth、Cloudflare Tunnel、FRP 想怎么接就怎么接，手机侧不需要代理。

> 本项目接替早期的 AngryUI（基于 Claude Code UI 的那套实现）。旧实现没有走 ACP 协议，只能靠解析文本猜状态，能力与准确度都很有限，因此被废弃。
>
> 仓库内的包名仍沿用 `agy_acp`（`@agy-acp/shared` / `@agy-acp/server` / `@agy-acp/web`），产品名是 AngryUI。

## 典型使用场景

**一台常开的机器、一个地址。人在外面用手机，在桌前用电脑，接的是同一个 Agent、同一批会话。**

```
┌───────────────────────────────┐        ┌────────────────────────────────┐
│  常驻主机（7×24 不关机）        │        │  手机 —— 移动浏览器 / PWA       │
│  • launchd / systemd --user   │        │  • 添加到主屏                   │
│  • 开机自启                    │        │  • 单手输入区                   │
│  • 崩溃自愈                    │        │  • 审批卡片在拇指下方            │
│  • 每个会话一个 agy acp worker │        └───────────────┬────────────────┘
└───────────────┬───────────────┘                        │
                │       局域网 · Tailscale · Caddy ·        │
                │       Cloudflare Tunnel · FRP             │
                └────────────────┬────────────────────────┘
                                 ▼
                     ┌───────────────────────────┐
                     │  AngryUI 跑在 :8787       │
                     │  REST + WebSocket + PWA   │
                     │  单进程、单端口            │
                     └───────────────────────────┘
                                 ▲
                                 │  同一个地址，更宽的版面
                     ┌───────────┴───────────────┐
                     │  桌面浏览器                │
                     │  • 分栏 + 图标侧栏          │
                     │  • 键盘快捷键               │
                     │  • 宽幅 Diff 面板           │
                     └───────────────────────────┘
```

| | |
| :-- | :-- |
| **常开固定设备** | 载体机是一台不睡的机器：Mac mini、Linux 小主机、NAS 或 VPS。`launchd` / `systemd --user` 负责开机自启与崩溃重启，人还没起来它就已经在跑了。 |
| **手机随时接入** | 服务只开一个端口，别的不管。前面套 Tailscale、Caddy Basic Auth、Cloudflare Tunnel 或 FRP 都行；也可以直接用启动时打印的局域网地址。手机侧不需要装 App、不需要代理：打开网址、加到主屏，就是一个原生 App 的样子。 |
| **桌面浏览器同样能用** | 同一个地址在桌面浏览器里会展开成宽屏版面：常驻侧栏、独立的 Diff 面板、`Mod` 快捷键。不用另外装任何东西。 |
| **只有服务端是常驻的** | 空闲会话 worker 会在 `server.idleTimeoutMinutes`（默认 30 分钟）后被回收以省内存，但服务端进程本身不会自己退出。它的存活交给 `launchd` / `systemd`，凭证的存活交给钥匙串。 |

## 截图

| 移动端对话 | 移动端审批 |
| :-- | :-- |
| <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/screenshots/mobile-chat.png" alt="移动端对话与悬浮输入区" width="300" /> | <img src="https://raw.githubusercontent.com/jasoninAir/AngryUI/main/assets/screenshots/mobile-permission.png" alt="移动端权限审批卡片" width="300" /> |

## 特性

| | |
| :-- | :-- |
| **协议原生** | 模型 / 思考等级 / 模式 / 技能列表来自 ACP 元数据；未知协议更新优雅降级为折叠只读块，不丢事件 |
| **内联图片** | agent 产出的图片以 ACP 原生内容块下发，直接内联渲染——base64、`resource_link`、`resource` 图片 URI 都能认；本地路径走带路径守卫的资源接口代理，不直接暴露给浏览器 |
| **富文本 Markdown** | GitHub 风格 Markdown：表格、任务列表、删除线、代码高亮、KaTeX 公式、Mermaid 图表——agent 自己的输出就走这套渲染器 |
| **GitHub 风格提示块** | `> [!NOTE]`、`> [!TIP]`、`> [!IMPORTANT]`、`> [!WARNING]`、`> [!CAUTION]` 五种引用块渲染成带图标的彩色提示条，和 GitHub 一致 |
| **可放大的媒体** | 点任意图片、附件或 Mermaid 图表进入全屏灯箱：0.5×～4× 缩放、一键复位、旋转，配 `+` / `-` / `0` / `Esc` 快捷键 |
| **PDF 预览** | 目录树或产物面板里的 PDF 点开进入逐页阅读器：可缩放、可翻页，文件名与大小沿用与其他预览一致的外壳。渲染器按需下载，不打开 PDF 就不会多拉一个字节 |
| **二进制预览** | 项目目录树里的图片点开进入缩放灯箱，不再被当作无法读取的文本而报错 |
| **多会话** | 每会话独立 worker + 独立历史；断线、切后台自动重连并按 `seq` 增量补流 |
| **过程可见** | 思考链与工具调用折叠成一行（如 `思考 · 8 个工具调用`），点开才展开 |
| **随时纠偏** | agent 生成中也能补话：「排队发送」等本轮结束后送达，「打断并发送」立刻中断当前轮并按新指令重来；等待审批时同样可用 |
| **权限可控** | 逐条审批卡片；另有「单会话免审批」与「所有会话免审批」两级总闸 |
| **额度面板** | 5 小时 / 每周窗口余额与重置倒计时，数据来自桌面端直连、CLI `statusLine` 无头采集或本地快照 |
| **一键复制** | 用户消息可一键复制（故障后重发）；回复默认复制 Markdown，可切换纯文本 `.txt` |
| **每轮模型 ID** | 服务端在每轮开始时记录当时的模型配置，直接标在回复文本下方 |
| **移动端优先** | 输入框内直接键入 `/` 与 `@` 唤起补全；底部控件在窄屏自动收成图标 |
| **可安装 PWA** | iOS / Android 上「添加到主屏」后独立窗口启动，有图标、没有浏览器地址栏 |
| **悬浮输入区** | 输入区不铺满整列：浅灰胶囊在上（模型、强度、模式、额度），白色输入胶囊嵌在其内（附件 / 输入 / 发送）；随草稿向上增高，发送与排队按钮固定在右下角 |
| **多语言** | 英文 / 简体中文 / 繁体中文 / 西班牙语 / 日语 / 法语，选择会被记住 |
| **日间 / 夜间** | 跟随系统或手动指定，首帧前生效不闪屏 |
| **工作区检查器** | 只读 Git Diff、Artifacts 产物、项目目录树，全部可在手机上预览 |

### 富文本输出

回复区是一个完整的 Markdown 渲染器，agent 写什么就直接按格式呈现，不再是一堵纯文本墙。

| | |
| :-- | :-- |
| **GitHub 风格 Markdown** | 表格、任务列表、删除线、自动链接 |
| **代码** | 围栏代码块带语法高亮和复制按钮 |
| **公式** | `$inline$` 与 `$$block$$` 由 KaTeX 渲染 |
| **图表** | 标记为 `mermaid` 的围栏代码块渲染成真正的图表，并可进入缩放灯箱 |
| **提示块** | GitHub 五种提示块——`> [!NOTE]`、`> [!TIP]`、`> [!IMPORTANT]`、`> [!WARNING]`、`> [!CAUTION]`——渲染成带图标的彩色块 |

图片两个方向都支持：agent 在回复里附的图片直接内联渲染，Markdown 里的相对路径则相对会话工作区解析。点任意一张都能打开灯箱，缩放范围 0.5×～4×，键盘可用 `+` / `-` / `0` / `Esc` 操作。

## 快速开始

### 前置条件

1. Node.js `>= 20`（开发环境实测 `v26.13.1`）
2. 本机已安装并登录 Antigravity CLI（`agy acp --login`）

### 从 npm 安装（推荐）

从 npm 全局安装并注册后台服务，只需一行命令：

```bash
npm install -g angryui && agy-acp install
```

后续更新或卸载：

```bash
npm update -g angryui && agy-acp restart
agy-acp uninstall && npm uninstall -g angryui
```

### 从源码一条命令安装

脚本会拉取源码、装好依赖、构建一次，把项目装成**全局包**（`agy-acp` 在任何目录下都能用），再注册后台服务：

```bash
curl -fsSL https://raw.githubusercontent.com/jasoninAir/AngryUI/main/install.sh | bash
```

源码默认放在 `~/.agy-acp/app`（`--dir <path>` 可改），配置仍然在 `~/.agy-acp/config.json`。
加 `--no-service` 可以只装命令、不注册后台服务。

卸载（停服务、摘掉全局命令、删源码）：

```bash
bash ~/.agy-acp/app/uninstall.sh
```

配置默认保留；想连配置一起删就加 `--purge`。

### 开发运行

```bash
npm install
npm run build
npm start
```

默认地址 `http://127.0.0.1:8787`；启动时会在终端打印所有网卡 IPv4 地址（局域网、Tailscale 等），手机直接用那个 IP 访问。

### 常驻部署（推荐用于 7×24 主机）

`npm start` 只是前台调试入口。生产运行由 macOS `launchd`、Linux `systemd --user` 或 Windows 任务计划程序托管，三端都用同一个全局命令 `agy-acp` 管理：

```bash
npm install
npm run build
npx agy-acp install     # 或：cd packages/server && npm link && agy-acp install
```

`agy-acp install` 会按平台选择托管方式、写入服务定义并注册，做到开机自启、崩溃自愈：

- **macOS**：`~/Library/LaunchAgents/com.agy-acp.server.plist`（`RunAtLoad` + `KeepAlive`）
- **Linux**：`~/.config/systemd/user/agy-acp.service`（`Restart=always`、`WantedBy=default.target`）
- **Windows**：名为 `agy-acp` 的**当前用户计划任务**（登录触发、`ExecutionTimeLimit=PT0S`、`RestartOnFailure`、免管理员、无 `.vbs`）

随后链接全局命令。装完可以跑一次 `agy-acp doctor`，一屏看清依赖、凭证、服务、防火墙与代理状态。

> 这就是「一台一直插着电的机器」想要的形态：重启或崩溃之后服务自己回来，你在手机那边要做的只是打开网址。

| 命令 | 作用 |
| :--- | :--- |
| `agy-acp install` | 安装 / 更新后台服务并链接全局命令（幂等） |
| `agy-acp uninstall` | 停止并移除后台服务 |
| `agy-acp start` / `stop` / `restart` | 启停 / 重启服务 |
| `agy-acp status` | 服务状态、监听端口、健康检查（Linux 另报 `linger`） |
| `agy-acp logs [-f]` | 查看 / 跟踪服务日志（Linux 走 `journalctl`，Windows 走 `~\.agy-acp\logs\agy-acp.log`） |
| `agy-acp doctor` | 体检：依赖、凭证、服务、网络与代理 |
| `agy-acp build` | 重新构建 shared + server + web |
| `agy-acp auth:status` | 查看 Antigravity 凭证状态（系统密钥环 / CLI 凭证文件） |
| `agy-acp auth:sync` | 从系统密钥环回写 Antigravity CLI 凭证文件（macOS / Linux） |

### Linux 注意事项

- **SSH 断开后别让服务被杀。** `systemd --user` 会在用户最后一个会话结束时停掉该用户的单元，无头服务器上就等于「关掉 SSH 服务就挂了」。执行一次即可持久生效：
  ```bash
  loginctl enable-linger $USER
  ```
  `agy-acp install` 与 `agy-acp doctor` 都会报告 linger 是否已启用。
- **用版本管理器装的 Node**（nvm / fnm / volta / mise）没问题：`agy-acp install` 会把安装时那个 `node` 的绝对路径写进 unit，并把该目录放进服务 `PATH`。之后换了 Node 版本，重跑一次 `agy-acp install` 即可。
- **容器 / WSL1 / 精简镜像**没有 `systemd --user`，请用 `npm start` 前台运行。没有 `lsof` 或 `python3` 时也能正常工作：端口诊断降级为「端口被占用」，额度面板回退到本地快照。
- **防火墙**：若 `ufw` 或 `firewalld` 处于启用状态，需要放行端口（`sudo ufw allow 8787/tcp`）。`agy-acp doctor` 检测到时会提示。

手动部署方式（不走 CLI）：

- **macOS (`launchd`)**：复制 [deploy/com.agy-acp.server.plist](https://github.com/jasoninAir/AngryUI/blob/main/deploy/com.agy-acp.server.plist) 到 `~/Library/LaunchAgents/`（把 `YOUR_USER` 换成你的家目录、`YOUR_REPO_ROOT` 换成本仓库的绝对路径），再 `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.agy-acp.server.plist`
- **Linux (`systemd --user`)**：复制 [deploy/agy-acp.service](https://github.com/jasoninAir/AngryUI/blob/main/deploy/agy-acp.service) 到 `~/.config/systemd/user/`（把 `YOUR_REPO_ROOT` 换成本仓库的绝对路径），然后 `systemctl --user enable --now agy-acp.service`
- **Windows（可选服务）**：[deploy/windows/agy-acp.winsw.xml](https://github.com/jasoninAir/AngryUI/blob/main/deploy/windows/agy-acp.winsw.xml) 是 WinSW 描述文件，[deploy/windows/install-service.ps1](https://github.com/jasoninAir/AngryUI/blob/main/deploy/windows/install-service.ps1) 负责填占位符并安装。这条路需要管理员权限和专用服务账号——脚本会拒绝 `LocalSystem`。

### Windows 注意事项

- **安装**：`agy-acp install` 注册一个**当前用户的计划任务**，任务名 `agy-acp`：免管理员、不需要服务账号、不依赖 `.vbs`。它在登录时启动，没有 72 小时执行时长限制，电池供电也继续跑，崩溃后自动重启。`agy-acp status` 会显示当前用的是哪种托管方式，`agy-acp uninstall` 负责清理。
- **日志在哪**：任务计划程序启动控制台时没有终端，所以由服务端自己写日志和 pid 文件——`~\.agy-acp\logs\agy-acp.log`（单个 10 MB，保留 3 个）和 `~\.agy-acp\server.pid`。`agy-acp logs [-f]` 读的就是它；前台 `npm start` 不产生文件。
- **登录时不弹黑框**：任务动作是 `conhost.exe powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -Command "…"`。用 conhost 包住 PowerShell 很重要：Windows 11 24H2 及以后默认终端会接管进程从而忽略 `-WindowStyle Hidden`，仍然会闪一个窗口。
- **其它安装模式**：
  - `--mode startup` 写入 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\agy-acp`，用一个轻量隐藏启动器拉起控制台。当组策略禁止 `schtasks` 时用它——任务注册被拒绝时 `agy-acp install` 会自动回退到该模式。
  - `--mode service` 会打印上面那条可选 WinSW 服务的确切命令。
- **用版本管理器装的 Node**（nvm-windows / fnm / Volta）没问题：任务里记录的是稳定 `node.exe` 的绝对路径（`NVM_SYMLINK`、`%ProgramFiles%\nodejs`、Volta shim 或 fnm 的 default 别名）。换了 Node 版本后重跑一次 `agy-acp install`。
- **长路径**：超过 260 字符的路径需要长路径支持。`agy-acp doctor` 会报告 `LongPathsEnabled` 注册表状态以及开启命令（管理员 PowerShell）：
  ```powershell
  reg add HKLM\SYSTEM\CurrentControlSet\Control\FileSystem /v LongPathsEnabled /t REG_DWORD /d 1 /f
  ```
- **防火墙**：Windows 没有放行规则的入站连接会被拦下。只在**专用网络**配置文件上放行端口：
  ```powershell
  netsh advfirewall firewall add rule name="agy-acp" dir=in action=allow protocol=TCP localport=8787 profile=private
  ```
  找不到规则时 `agy-acp doctor` 会原样打印这条命令。
- **凭证**：Antigravity CLI 把 OAuth token 存在 **Windows 凭据管理器**（条目 `gemini:antigravity`）。服务端通过 `CredReadW` 读取——一段很小的 PowerShell 片段，秘密既不进命令行也不进日志——再镜像回 `~\.gemini\antigravity-cli\antigravity-oauth-token`，无头的 `agy acp` worker 读的就是这个文件。若策略把 PowerShell 限制成受限语言模式，该读取会被跳过，改为只用 token 文件；遇到这种情况在自己终端里执行一次 `agy acp --login`。
- **额度面板**：实时额度探针需要伪终端。Windows 上通过 ConPTY（`CreatePseudoConsole`）创建，因此面板与 macOS / Linux 一样显示实时额度。Windows 10 1808 及更早版本（以及策略禁用了它所需的 PowerShell 片段时）会跳过实时探针，回退到最近一次的载荷。
- **WSL2 互通**：在 `%UserProfile%\.wslconfig` 里设置 `networkingMode=mirrored`（Windows 11 22H2 及以后），WSL2 与 Windows 共用网络，可直接访问 `http://localhost:8787`；不开启则从 Windows 侧做端口转发：
  ```powershell
  netsh interface portproxy add v4tov4 listenport=8787 listenaddress=0.0.0.0 connectport=8787 connectaddress=<windows-ip>
  ```
  并在防火墙的专用网络配置文件上放行该端口。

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
    "binPath": "agy",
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

在 Windows 上这些 `Ctrl` 组合键同时也是浏览器快捷键：Chrome 与 Edge 会自己吃掉 `Ctrl+B`（书签栏）、`Ctrl+,`（浏览器设置）以及 `Ctrl+Shift+M` / `Ctrl+Shift+D` / `Ctrl+Shift+H` / `Ctrl+Shift+E`（切换配置文件、收藏所有标签页、主页、搜索标签页）。在普通标签页里浏览器先处理，页面根本收不到；**安装成 PWA 窗口**后（没有标签栏、没有浏览器界面）它们才会送达页面。Windows 上若有快捷键没反应，先把应用装成 PWA。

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

Windows 上是同一套机制，只是凭证放在 **Windows 凭据管理器**里：CLI 存成 `gemini:antigravity` 条目，服务端通过 `CredReadW` 读出来，再用同一个 `CredentialKeeper` 镜像回 CLI 凭证文件。这里没有「始终允许」的弹窗可点——如果服务端报告凭证读不到（受限语言模式挡住了那段 PowerShell），在自己终端里执行一次 `agy acp --login` 再重启服务即可。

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

## 浏览器支持

界面是现代 PWA，凡是能用平台原生能力的地方就用原生：菜单用 Popover API、响应式版面用 CSS 容器查询、焦点陷阱浮层用原生 `<dialog>`、长会话列表用 `content-visibility`。

| 浏览器 | 最低版本 |
| :-- | :-- |
| Safari（iOS / macOS） | 17 |
| Chrome / Edge | 114 |
| Firefox | 125 |

更老的浏览器仍能加载与对话，只是部分浮层会退化成简化行为。核心功能（ACP 会话、流式输出、审批、额度）不受影响。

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
