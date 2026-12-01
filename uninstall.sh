#!/usr/bin/env bash
#
# 卸载 AngryUI 远程控制台。
#
# 停掉后台服务、摘掉全局命令、删掉源码目录。
# 配置（~/.agy-acp/config.json）默认保留 —— 里面是端口、工作区、阈值这些
# 自己的设置，删了要重新配。想连配置一起清就加 --purge。
#
#   bash ~/.agy-acp/app/uninstall.sh
#
# 常用参数：
#   --keep-source  只停服务，不删源码
#   --purge        连 ~/.agy-acp 下的配置一起删
#   --yes          不询问，直接执行
set -euo pipefail

# The script usually lives in the directory it installed, so that is the
# default place to look for the source.
SCRIPT_DIR="$(cd "$(dirname "$0")" 2>/dev/null && pwd)"
if [ -z "${AGY_ACP_INSTALL_DIR:-}" ] && [ -f "$SCRIPT_DIR/package.json" ]; then
  INSTALL_DIR="$SCRIPT_DIR"
else
  INSTALL_DIR="${AGY_ACP_INSTALL_DIR:-$HOME/.agy-acp/app}"
fi
CONFIG_DIR="${AGY_ACP_CONFIG_DIR:-$HOME/.agy-acp}"
KEEP_SOURCE=0
PURGE=0
ASSUME_YES=0

while [ $# -gt 0 ]; do
  case "$1" in
    --keep-source) KEEP_SOURCE=1; shift ;;
    --purge) PURGE=1; shift ;;
    --yes|-y) ASSUME_YES=1; shift ;;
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

confirm() {
  [ "$ASSUME_YES" -eq 1 ] && return 0
  printf '%s' "    $1 [y/N] "
  read -r answer
  case "$answer" in
    y|Y|yes|YES) return 0 ;;
    *) return 1 ;;
  esac
}

# ---------------------------------------------------------------- 后台服务
step "停止并移除后台服务"
if command -v agy-acp >/dev/null 2>&1; then
  if agy-acp uninstall; then
    ok "后台服务已移除"
  else
    warn "没有找到已注册的服务，跳过"
  fi
else
  warn "找不到 agy-acp 命令，跳过"
fi

# ---------------------------------------------------------------- 全局命令
step "移除全局命令"
if npm unlink -g angryui >/dev/null 2>&1; then
  ok "全局包 angryui 已摘除"
elif npm unlink -g @agy-acp/server >/dev/null 2>&1; then
  ok "全局链接已摘除"
else
  warn "没有找到全局安装的 angryui，跳过"
fi

# ---------------------------------------------------------------- 源码
if [ "$KEEP_SOURCE" -eq 1 ]; then
  info "按要求保留源码：$INSTALL_DIR"
else
  step "删除源码目录"
  if [ -d "$INSTALL_DIR" ]; then
    if confirm "删除 $INSTALL_DIR ？"; then
      rm -rf "$INSTALL_DIR"
      ok "已删除 $INSTALL_DIR"
    else
      info "已跳过"
    fi
  else
    info "源码目录不存在，跳过"
  fi
fi

# ---------------------------------------------------------------- 配置
if [ "$PURGE" -eq 1 ]; then
  step "删除配置"
  if [ -d "$CONFIG_DIR" ]; then
    rm -rf "$CONFIG_DIR"
    ok "已删除 $CONFIG_DIR"
  else
    info "配置目录不存在，跳过"
  fi
else
  info "配置保留在 ${CONFIG_DIR}（要一起删就加 --purge）"
fi

printf '\n%s\n' "${BOLD}卸载完成${OFF}"
printf '\n'
