#!/usr/bin/env bash
# Vercel「Ignored Build Step」脚本：frontend / admin 两个 Vercel 项目共用，
# 用来跳过不会改变构建产物的构建，节省 Build CPU 费用。
#
# 用法（Vercel 项目 Settings → Git → Ignored Build Step，Root Directory 无关）：
#   bash "$(git rev-parse --show-toplevel)/scripts/vercel-ignore-build.sh" frontend
#   bash "$(git rev-parse --show-toplevel)/scripts/vercel-ignore-build.sh" admin
#
# 退出码按 Vercel 约定：0 = 跳过本次构建，1 = 继续构建。
# 兜底原则：任何判断不了的情况一律构建（最坏只是多花钱，不会漏发布）。
#
# 跳过规则：
#   1. sync/* 分支：只是把 main 同步回 dev，内容已构建过，不需要预览。
#   2. 其他分支：本项目依赖的目录相对「上次成功构建」没有变化就跳过。
#      main / dev 是长期部署线，缺少基准时直接构建，不猜。
#
# 依赖目录要和各包 package.json 的 workspace 依赖保持一致；
# 新增 workspace 依赖时同步改下面的 WATCH_*。
set -u

PROJECT="${1:-}"
REF="${VERCEL_GIT_COMMIT_REF:-}"

log() { echo "[ignore-build] project=${PROJECT:-?} ref=${REF:-?} $*"; }

case "$PROJECT" in
  frontend) WATCH=(packages/frontend packages/reply-renderer packages/shared) ;;
  admin) WATCH=(packages/admin packages/admin-client packages/shared) ;;
  *)
    log "unknown project -> build"
    exit 1
    ;;
esac
# 依赖锁与工作区配置变化会影响所有项目的安装结果
WATCH+=(pnpm-lock.yaml package.json pnpm-workspace.yaml tsconfig.base.json)

cd "$(git rev-parse --show-toplevel)" || {
  log "cannot find repo root -> build"
  exit 1
}

case "$REF" in
  sync/*)
    log "sync branch -> skip"
    exit 0
    ;;
esac

# 找比较基准：优先用 Vercel 提供的「该项目该分支上次成功部署的提交」，这样一个 PR
# 分多次 push 时不会因为只看最后一个提交而漏掉前面的前端改动。
resolve_base() {
  if [[ -n "${VERCEL_GIT_PREVIOUS_SHA:-}" ]] &&
    git cat-file -e "${VERCEL_GIT_PREVIOUS_SHA}^{commit}" 2>/dev/null; then
    echo "$VERCEL_GIT_PREVIOUS_SHA"
    return 0
  fi
  # 长期部署线没有基准就不猜，直接构建
  [[ "$REF" == "main" || "$REF" == "dev" ]] && return 1
  # 新分支首次 push：和 dev / main 的分叉点比较，覆盖整个分支的改动
  local ref
  for ref in origin/dev origin/main; do
    if git rev-parse --verify -q "$ref" >/dev/null; then
      git merge-base HEAD "$ref" 2>/dev/null && return 0
    fi
  done
  return 1
}

BASE="$(resolve_base)" || {
  log "no base to compare -> build"
  exit 1
}

# 只有 diff 明确「无差异」(0) 才跳过；有差异(1)或 git 出错(其他码)都构建。
if git diff --quiet "$BASE" HEAD -- "${WATCH[@]}" 2>/dev/null; then
  log "no changes in watched paths since ${BASE:0:7} -> skip"
  exit 0
fi
log "changes in watched paths since ${BASE:0:7} (or diff failed) -> build"
exit 1
