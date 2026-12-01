#!/usr/bin/env bash
#
# 安装 AngryUI 远程控制台。
#
# 这一步把源码拉下来、装好依赖、构建一次，然后把项目装成**全局包**，
# 让 `agy-acp` 命令在任何目录下都能用，最后注册成开机自启的后台服务。
#
#   curl -fsSL https://raw.githubusercontent.com/jasoninAir/AngryUI/main/install.sh | bash
#
# 常用参数：
#   --dir <path>    源码放在哪里（默认 ~/.agy-acp/app）
#   --branch <name> 拉哪个分支（默认 main）
#   --no-service    只装命令行，不注册后台服务
#   --no-build      跳过构建（源码已经是构建好的）
set -euo pipefail

REPO_URL="${AGY_ACP_REPO_URL:-https://github.com/jasoninAir/AngryUI.git}"
INSTALL_DIR="${AGY_ACP_INSTALL_DIR:-$HOME/.agy-acp/app}"
BRANCH="${AGY_ACP_BRANCH:-main}"
WANT_SERVICE=1
DO_BUILD=1

while [ $# -gt 0 ]; do
  case "$1" in
    --dir) INSTALL_DIR="$2"; shift 2 ;;
    --branch) BRANCH="$2"; shift 2 ;;
    --no-service) WANT_SERVICE=0; shift ;;
    --no-build) DO_BUILD=0; shift ;;
    -h|--help) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "未知参数: $1" >&2; exit 1 ;;
  esac
done

if [ -t 1 ]; then
  BOLD=$'\033[1m'; DIM=$'\033[2m'; GREEN=$'\033[32m'; YELLOW=$'\033[33m'; RED=$'\033[31m'; OFF=$'\033[0m'
else
  BOLD=''; DIM=''; GREEN=''; YELLOW=''; RED=''; OFF=''
fi

step() { printf '%s\n' "${BOLD}==> $*${OFF}"; }
info() { printf '%s\n' "    ${DIM}$*${OFF}"; }
ok()   { printf '%s\n' "    ${GREEN}✓${OFF} $*"; }
warn() { printf '%s\n' "    ${YELLOW}!${OFF} $*"; }
die()  { printf '%s\n' "${RED}✗ $*${OFF}" >&2; exit 1; }

# ---------------------------------------------------------------- 前置检查
step "检查依赖"

command -v git >/dev/null 2>&1 || die "找不到 git，请先安装 git"
info "git      $(git --version | awk '{print $3}')"

command -v npm >/dev/null 2>&1 || die "找不到 npm，请先安装 Node.js"
info "npm      $(npm --version)"

if ! command -v node >/dev/null 2>&1; then
  die "找不到 node，请先安装 Node.js（需要 >= 20.12.2）"
fi
NODE_VERSION="$(node --version)"
NODE_MAJOR="$(printf '%s' "$NODE_VERSION" | sed 's/^v//' | cut -d. -f1)"
NODE_MINOR="$(printf '%s' "$NODE_VERSION" | sed 's/^v//' | cut -d. -f2)"
if [ "$NODE_MAJOR" -lt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -lt 12 ]; }; then
  die "Node.js 版本过低（${NODE_VERSION}），需要 >= 20.12.2"
fi
info "node     $NODE_VERSION"

if command -v agy >/dev/null 2>&1; then
  info "agy      $(command -v agy)"
else
  warn "没有找到 Antigravity CLI（agy），控制台会起来但无法对话"
  warn "安装后用 agy acp --login 登录"
fi

# ---------------------------------------------------------------- 拉取源码
step "拉取源码"
if [ -d "$INSTALL_DIR/.git" ]; then
  info "已有源码，更新到 $BRANCH"
  git -C "$INSTALL_DIR" fetch --depth 1 origin "$BRANCH"
  git -C "$INSTALL_DIR" checkout -q "origin/$BRANCH"
  git -C "$INSTALL_DIR" reset --hard "origin/$BRANCH"
else
  mkdir -p "$(dirname "$INSTALL_DIR")"
  info "克隆到 $INSTALL_DIR"
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$INSTALL_DIR"
fi
ok "源码就绪：$INSTALL_DIR"

cd "$INSTALL_DIR"

# ---------------------------------------------------------------- 依赖与构建
if [ "$DO_BUILD" -eq 1 ]; then
  step "安装依赖"
  if [ -f package-lock.json ]; then
    npm ci --no-audit --no-fund
  else
    npm install --no-audit --no-fund
  fi
  ok "依赖已安装"

  step "构建"
  npm run build
  ok "构建完成"
else
  info "跳过依赖安装与构建"
fi

# ---------------------------------------------------------------- 装成全局包
step "装成全局包"
# 之前装过的版本可能还占着 agy-acp 这个命令，先把它摘掉再装。
npm unlink -g angryui >/dev/null 2>&1 || true
npm unlink -g @agy-acp/server >/dev/null 2>&1 || true
GLOBAL_BIN="$(npm prefix -g)/bin"
rm -f "$GLOBAL_BIN/agy-acp" "$GLOBAL_BIN/agy-acp.cmd" "$GLOBAL_BIN/agy-acp.ps1" 2>/dev/null || true

# 在仓库根目录 npm link：全局的 agy-acp 指向这份源码，
# 改了源码重新构建就能生效，不用反复重装。
if npm link >/dev/null 2>&1; then
  ok "已链接为全局命令：agy-acp"
else
  warn "npm link 失败，改用 npm install -g ."
  npm install -g . --no-audit --no-fund
  ok "已安装为全局包：agy-acp"
fi

if ! command -v agy-acp >/dev/null 2>&1; then
  warn "当前 shell 找不到 agy-acp；新开一个终端，或把 npm 全局 bin 目录加入 PATH"
fi

# ---------------------------------------------------------------- 后台服务
if [ "$WANT_SERVICE" -eq 1 ]; then
  step "注册后台服务"
  if agy-acp install; then
    ok "后台服务已注册（开机自启、崩溃自动重启）"
  else
    warn "后台服务注册失败，可以稍后手动执行: agy-acp install"
  fi
fi

# ---------------------------------------------------------------- 收尾
printf '\n%s\n' "${BOLD}安装完成${OFF}"
cat <<EOF
    全局命令   agy-acp status     查看服务状态
                agy-acp doctor     检查依赖、凭证、网络
                agy-acp logs -f    跟踪日志
    源码目录   $INSTALL_DIR
    卸载       bash $INSTALL_DIR/uninstall.sh
EOF
printf '\n'
