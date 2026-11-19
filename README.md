# agy_acp

基于 Antigravity 官方 `agy acp`（Agent Client Protocol, JSON-RPC 2.0 over stdio）的本机单端口直连 Web/PWA 移动端遥控台。

- 载体机单进程同时托管 REST API、WebSocket（`/ws`）与移动端优先 React PWA 静态站点（默认 `0.0.0.0:8787`）。
- 网络层完全解耦：可自由搭配 Tailscale、Caddy Basic Auth、Cloudflare Tunnel 或 FRP 实现境内低延迟直连，手机侧无需代理。
- 严格基于 ACP 元数据动态渲染模型、思考强度、模式与 `/` Skills 补全，零前端硬编码枚举；未知协议更新优雅降级为折叠只读块。

## 架构概览

- `packages/shared` (`@agy-acp/shared`)：前后端共享领域事件（`DomainEvent`）、WS 帧协议、REST DTO 与无副作用快照归约器 `applyDomainEventToSnapshot`。
- `packages/server` (`@agy-acp/server`)：Node.js 20+ / Hono / `ws` / `@agentclientprotocol/sdk` 单点协议适配、多会话独立 Worker 池、`RingBuffer(2000)` 增量补流、路径 `realpath` 白名单、只读 Git Diff 与 Artifacts 服务。
- `packages/web` (`@agy-acp/web`)：React 19 / Vite / Tailwind CSS / Zustand PWA，支持断线与切后台自动重连补流、中文 IME 防误触、`@` 工作区文件嵌入、5MB 图片压缩上传、移动端单栏 Unified Diff 与 Artifacts（Markdown/Mermaid/图片缩放）预览。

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

### CLI 参数与环境变量

| 参数 / 环境变量 | 说明 | 默认值 |
| :--- | :--- | :--- |
| `--host` / `AGY_ACP_HOST` | 监听地址 | `0.0.0.0` |
| `--port` / `AGY_ACP_PORT` | 监听端口 | `8787` |
| `--config` / `AGY_ACP_CONFIG` | 配置文件路径 | `~/.agy-acp/config.json` |
| `AGY_ACP_BIN` | `agy` 可执行文件路径 | `/Users/jason/.local/bin/agy` |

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

## 常驻自启部署

- **macOS (`launchd`)**：复制 [com.agy-acp.server.plist](deploy/com.agy-acp.server.plist) 到 `~/Library/LaunchAgents/`，替换 `YOUR_USER` 与 `node` 绝对路径后执行：
  ```bash
  mkdir -p ~/Library/Logs
  launchctl load -w ~/Library/LaunchAgents/com.agy-acp.server.plist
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
