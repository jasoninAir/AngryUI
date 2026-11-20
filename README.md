# agy_acp

基于 Antigravity 官方 `agy acp`（Agent Client Protocol, JSON-RPC 2.0 over stdio）的本机单端口直连 Web/PWA 移动端遥控台。

- 载体机单进程同时托管 REST API、WebSocket（`/ws`）与移动端优先 React PWA 静态站点（默认 `0.0.0.0:8787`）。
- 网络层完全解耦：可自由搭配 Tailscale、Caddy Basic Auth、Cloudflare Tunnel 或 FRP 实现境内低延迟直连，手机侧无需代理。
- 严格基于 ACP 元数据动态渲染模型、思考强度、模式与 `/` Skills 补全，零前端硬编码枚举；未知协议更新优雅降级为折叠只读块。

## 架构概览

- `packages/shared` (`@agy-acp/shared`)：前后端共享领域事件（`DomainEvent`）、WS 帧协议、REST DTO 与无副作用快照归约器 `applyDomainEventToSnapshot`。
- `packages/server` (`@agy-acp/server`)：Node.js 20+ / Hono / `ws` / `@agentclientprotocol/sdk` 单点协议适配、多会话独立 Worker 池、`RingBuffer(2000)` 增量补流、路径 `realpath` 白名单、只读 Git Diff 与 Artifacts 服务、Antigravity 账号额度查询（`QuotaService`，服务端缓存）。
- `packages/web` (`@agy-acp/web`)：React 19 / Vite / Tailwind CSS / Zustand PWA，支持断线与切后台自动重连补流、中文 IME 防误触、`@` 工作区文件嵌入、5MB 图片压缩上传、移动端单栏 Unified Diff 与 Artifacts（Markdown/Mermaid/图片缩放）预览。视觉层用 `index.css` 里的 `@theme` token 统一（canvas / surface / hairline / ink 三级 / 单一 accent），走「留白 + 发丝线 + 单一强调色」的极简语言，去掉了胶囊式控件。

## 快速开始

### 前置条件

1. Node.js `>= 20`（当前开发环境实测 `v26.13.1`）
2. 本机已安装并登录 Antigravity CLI（`/Users/jason/.local/bin/agy`；如需重新登录可执行 `agy acp --login`）

### 安装、构建与启动

```bash
npm install
npm run build
npm start
```

默认访问地址：`http://127.0.0.1:8787`（启动时会在终端打印所有网卡 IPv4 地址，如局域网与 Tailscale IP）。

### 服务管理命令 `agy-acp`（推荐）

`npm start` 只是前台调试用的开发入口：它不先构建、依赖当前目录、且与常驻服务抢占同一端口。生产运行由 macOS `launchd`（Linux `systemd --user`）托管，统一用全局命令 `agy-acp` 管理：

```bash
npm install
npm run build
npx agy-acp install     # 或：cd packages/server && npm link && agy-acp install
```

`agy-acp install` 会写入 `~/Library/LaunchAgents/com.agy-acp.server.plist`（`RunAtLoad` + `KeepAlive`，开机自启、崩溃自愈）、注册 launchd 服务并链接全局命令。

| 命令 | 作用 |
| :--- | :--- |
| `agy-acp install` | 安装 / 更新 launchd 服务并链接全局命令（幂等，可重复执行） |
| `agy-acp start` | 启动服务（若已卸载则自动重新注册） |
| `agy-acp stop` | 停止服务（`bootout`，plist 保留） |
| `agy-acp restart` | 重启服务 |
| `agy-acp status` | 查看服务状态、监听端口、健康检查结果 |
| `agy-acp logs [-f]` | 查看 / 跟踪服务日志（`~/Library/Logs/agy-acp.stdout.log`） |
| `agy-acp build` | 重新构建 shared + server + web |
| `agy-acp auth:status` | 查看 Antigravity 凭证状态（钥匙串 / CLI 凭证文件） |
| `agy-acp auth:sync` | 从 macOS 钥匙串回写 Antigravity CLI 凭证文件（见下文「凭证位置」） |

前台启动与常驻服务同端口时，`npm start` 不会再抛裸 `EADDRINUSE`，而是直接说明占用方：

```
⚠️  端口 8787 已被占用。
   占用进程: node (pid 12345) — 由 launchd 常驻服务 com.agy-acp.server 持有。
   该服务已设为开机自启，如需前台调试请先停止它：
     agy-acp stop
   或改用其它端口：
     npm start -- --port 8788
```

### CLI 参数与环境变量

前台进程（`npm start` / `node packages/server/dist/index.js`）支持以下参数；launchd 常驻服务不传参数，完全依赖 `~/.agy-acp/config.json`。

| 参数 / 环境变量 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `--host` / `AGY_ACP_HOST` | 监听地址 | `0.0.0.0` |
| `--port` / `AGY_ACP_PORT` | 监听端口 | `8787` |
| `--config` / `AGY_ACP_CONFIG` | 配置文件路径 | `~/.agy-acp/config.json` |
| `AGY_ACP_BIN` | `agy` 可执行文件路径 | `/Users/jason/.local/bin/agy` |
| `AGY_ACP_QUOTA_TOKEN_PATH` | Antigravity 账号凭证文件路径（钥匙串不可用时的回退） | `~/.gemini/antigravity-cli/antigravity-oauth-token` |

参数写法：`--host 127.0.0.1 --port 8901` 或 `--host=127.0.0.1 --port=8901` 均可。

优先级：`CLI 参数 > 环境变量 > ~/.agy-acp/config.json > 默认值`。

### 代理环境变量透传（常驻后台必读）

macOS `launchd` 或 Linux `systemd` 启动的服务不会自动继承交互式终端中的代理变量。请在 `~/.agy-acp/config.json` 的 `agy.proxyEnv` 中填入载体机本地代理（非空项会注入 `agy acp` 子进程）：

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
      "ALL_PROXY": "",
      "NO_PROXY": "localhost,127.0.0.1"
    }
  }
}
```

> **安全提醒**：`agy_acp` 默认不内置 Web 登录鉴权。请仅在受信任的 Tailscale / 内网，或配合 Caddy Basic Auth / Cloudflare Access 等外层鉴权网关暴露到公网。

## 账号额度查询

`agy acp` 协议本身不暴露账号额度（`session/new` 只返回模型 / 模式 / 思考等级等配置元数据，`usage_update` 只是单会话上下文占用）。额度来自 Antigravity 的真实配额通道，**无需保持桌面端开启**：

- **数据源优先级**：
  1. **Antigravity 桌面端语言服务器**（若桌面端正在运行，快速直连通道）：`POST http://127.0.0.1:<httpPort>/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`，端口与 CSRF 取自 `~/.gemini/antigravity/daemon/hub_*.json`（进程存活才用）。
  2. **CLI `statusLine` 契约无头采集**（无需桌面端，实测权威余额）：通过隔离临时目录 + 伪终端（PTY）短暂拉起 `agy --settings <ephemeral-settings.json>`，等待 `statusLine` 传入包含真实 `quota` 桶（`remaining_fraction`、`reset_time`）的 JSON 后原子落盘到 `~/.agy-acp/statusline.json` 并立即结束进程组；不改动用户全局 `~/.gemini/antigravity-cli/settings.json`，也不会在 `session/list` 中留下任何会话残留，同时自动透传 `agy.proxyEnv` 以兼容常驻 `launchd`。
  3. **本地快照回退**：仅当实时渠道都失败时回退到上次保存的真实快照（缓存于 `~/.agy-acp/quota-snapshot.json`，面板标注「快照」与时间）。
  4. **CLI 账号 HTTP 接口**（兜底参考值）：`POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary`。这是 Code Assist 视角，**经常恒返回 `remainingFraction: 1`（100%）**，仅在以上通道全部不可用且无快照时作为最后兜底并提示用户。
- **返回结构**：按额度组（Gemini / Claude+GPT / Gemini 4 Argon）组织的 5 小时窗口与每周窗口余额（`remainingFraction` + `resetTime`）。
- **凭证**：复用本机 Antigravity CLI 已保存的 OAuth 凭证。CLI 新版本已把凭证迁移进 **macOS 钥匙串**（service `gemini`、account `antigravity`），旧的 JSON 文件 `~/.gemini/antigravity-cli/antigravity-oauth-token` 会被删除。`QuotaService` 先读钥匙串（`/usr/bin/security find-generic-password -s gemini -a antigravity -w`），再回退到旧文件。凭证只在服务端读取，**不会**返回给浏览器，也不会写入日志。
  - 钥匙串条目默认只信任写入它的应用，`security` 读取会返回 `errSecInteractionNotAllowed (36)`。**首次需要在你自己终端里执行一次并点「始终允许」**：
    ```bash
    security find-generic-password -s gemini -a antigravity -w
    ```
  - 若返回 `not_signed_in`，说明本机 CLI 凭证已失效，执行 `agy acp --login` 重新登录。
- **客户端身份**：该账号接口仅对 Antigravity CLI 客户端应答（其他 User-Agent 返回 403 license 错误），因此请求携带 `User-Agent: antigravity/cli/<本机 CLI 版本>`；版本号从 ACP 握手结果中读取，CLI 升级后自动跟随。
- **服务端缓存**：`GET /api/quota` 默认缓存 60 秒，`GET /api/quota?refresh=1` 强制刷新。凭证缺失 / 过期 / 上游异常时返回 `available: false` 与中文原因，不返回 5xx。

前端：输入框下方的胶囊栏右侧新增「账号额度」按钮，点击展开额度面板（各额度组、5 小时 / 每周窗口余额条、重置倒计时、当前会话模型所属分组高亮、手动刷新）。

配置项（`~/.agy-acp/config.json`，均可省略）：

```json
{
  "quota": {
    "enabled": true,
    "keychainService": "gemini",
    "keychainAccount": "antigravity",
    "tokenPath": "~/.gemini/antigravity-cli/antigravity-oauth-token",
    "endpoint": "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary",
    "cacheTtlSeconds": 60
  }
}
```

## 新会话默认配置（模型 / 思考等级 / 模式）

ACP 协议**不允许**在建会话时指定模型：`session/new` 只接受 `cwd` / `additionalDirectories` / `mcpServers` / `systemPrompt`，默认值由 CLI 自己解析（实测当前为 **Gemini 4 Neon · High · Default**）。`agy --model/--effort/--mode` 与 `agy --settings '{"model":...}'` 对 `acp` 子命令都**不生效**（前者被拒、后者被忽略）。

所以本项目在 `session/new` 之后**自动补一次 `session/set_config_option`**：

- 设置面板 → 「新会话默认配置」→ 模型 / 思考等级 / 模式三项，每项留空 = 跟随 CLI 默认
- 存储在 `~/.agy-acp/config.json` 的 `sessionDefaults`，接口 `PATCH /api/settings`
- 服务端实现：`SessionManager.applySessionDefaults()`
- ⚠️ 两个已知的协议行为：**切换模型会把思考等级重置**为该模型自身的默认档（因此实现上先换模型、稍后再设思考等级并重试一次）；**每个模型族只支持自己的档位**（如 `gemini-4-argon` 只有 low/medium/high，选 xhigh 会被夹到 high）

## 免审批（--dangerously-skip-permissions）

`agy acp` 默认每条命令、每次改文件都要你点一次审批。本项目提供两级控制：

| 层级 | 位置 | 作用范围 | 默认 |
| :--- | :--- | :--- | :--- |
| **单会话** | 输入框右侧「免审批」开关 | 只对该会话生效（开启/关闭会重启该会话的 worker，CLI 会恢复会话历史） | 关 |
| **总闸** | 设置面板 →「所有会话免审批」 | 所有新会话 | 关 |

- 配置项：`~/.agy-acp/config.json` → `agy.dangerouslySkipPermissions`（总闸）、`skipPermissionsSessionIds`（单会话白名单）
- 接口：`PATCH /api/sessions/:id/skip-permissions` → `{ enabled }`
- 服务端实现：`SessionManager.buildSpawnArgs()`，仅当总闸开启或会话在白名单里才追加 `--dangerously-skip-permissions`
- 开启后 ACP 不再发 `session/request_permission`，前端审批卡片自然不再出现

默认模式已改为 `auto`（见「会话加星与筛选」上方的新会话默认配置），不再逐条弹窗。

> ⚠️ 免审批模式下 Agent 不会二次确认即可执行命令与改写文件。若实例通过公网暴露，请确保外层鉴权网关开启。

## 会话加星与筛选

- **加星**：会话行操作区的星标按钮（原「附加目录」按钮位置），写入 `~/.agy-acp/config.json` 的 `starredSessionIds`，接口 `PATCH /api/sessions/:id/star`
- **筛选**：侧边栏第二行三态分段控件 `全部 / 加星 / 活动`
  - 加星：只看 `starred` 的会话
  - 活动：只看 `status ∈ {running, awaiting_permission}` 或有待审批的会话
  - 空工作区分组自动隐藏

## 折叠的活动组

一条消息里连续的「思考」与「工具调用」会合并成一个活动组，默认只显示一行细条（如 `思考 · 8 个工具调用`），点击才展开内部各项；组内有正在执行的工具时折叠行带转圈指示。正文因此只剩问答内容，不再被一排药丸打断。分组逻辑是纯函数 `groupMessageBlocks()`（`packages/web/src/components/chat/activityGroups.ts`），带单元测试。

## 凭证位置（Antigravity CLI 登录态）

Antigravity CLI 新版把 OAuth 凭证写进了 **macOS 钥匙串**（service `gemini`、account `antigravity`），并删除了旧文件 `~/.gemini/antigravity-cli/antigravity-oauth-token`。这带来两个后果：

1. **无头 `agy acp` 进程读不到钥匙串**（钥匙串条目只信任写入它的应用，无头进程会拿到 `errSecInteractionNotAllowed`），它会回退去读旧文件 —— 文件没了就会变成 `You are not logged into Antigravity`，会话无法执行。
2. 需要额度数据的服务同样读不到凭证。

处理办法（一次性）：

```bash
# 1) 在你自己的终端里执行，macOS 弹窗后点「始终允许」
security find-generic-password -s gemini -a antigravity -w

# 2) 回写 CLI 凭证文件，让无头 agy acp 与额度查询都能读到
agy-acp auth:sync

# 3) 重启服务
agy-acp restart
```

`agy-acp auth:sync` 会把钥匙串里的 access token 写成 CLI 期望的 JSON 信封格式（`token.access_token` / `token.expiry`，权限 `0600`）。之后 `agy-acp auth:status` 可随时查看两处凭证的可用性。

> **注意**：第 1 步必须点「**始终允许**」。点「允许」只对那一次生效 —— CLI 下一次刷新 token 时会把旧文件删掉，届时 headless worker 又会掉线。
>
> 服务端内置 `CredentialKeeper`（`packages/server/src/auth/credential.ts`）：每 5 分钟检查一次 CLI 凭证文件，缺失或过期就从钥匙串重新写回。因此只要第 1 步做了「始终允许」，这个故障就不会再复发。

## 常驻自启部署

- **macOS (`launchd`)**：推荐直接用 `agy-acp install`（自动填入用户目录与 node 路径、注册服务、链接全局命令）。手动方式：
  ```bash
  mkdir -p ~/Library/Logs
  cp deploy/com.agy-acp.server.plist ~/Library/LaunchAgents/   # 替换 YOUR_USER 与 node 绝对路径
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.agy-acp.server.plist
  ```
- **Linux (`systemd --user`)**：复制 [agy-acp.service](deploy/agy-acp.service) 到 `~/.config/systemd/user/` 后执行：
  ```bash
  systemctl --user daemon-reload
  systemctl --user enable --now agy-acp.service
  ```

## 开发与测试

```bash
npm run typecheck   # 全仓库 TypeScript 类型检查
npm test            # 运行全部 Vitest 单元测试与 Mock ACP 集成测试
npm run dev:server  # 后端热重载开发模式
npm run dev:web     # 前端 Vite 开发模式（代理 /api 与 /ws 到 8787）
```
