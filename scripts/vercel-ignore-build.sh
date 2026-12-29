#!/usr/bin/env bash
# Vercel「Ignored Build Step」脚本：frontend / admin 两个 Vercel 项目共用，
# 用来跳过不需要的构建，节省 Build CPU 费用。
#
# 用法（Vercel 项目 Settings → Git → Ignored Build Step，Root Directory 无关）：
#   bash "$(git rev-parse --show-toplevel)/scripts/vercel-ignore-build.sh" frontend
#   bash "$(git rev-parse --show-toplevel)/scripts/vercel-ignore-build.sh" admin
#
# 退出码按 Vercel 约定：0 = 跳过本次构建，1 = 继续构建。
#
# 规则：
#   main：本项目依赖目录相对「上次成功构建」有变化才构建；没有基准就构建。
#   sync/*：不构建（只是把 main 同步回 dev，内容已构建过）。
#   其他分支（dev、feat/fix/codex/release 等）：默认不构建。本次 push 的最后一个提交信息带
#     [preview] 时两个项目都构建，带 [preview:frontend] / [preview:admin] 时只构建对应项目
#     （不区分大小写）。带标记时不看目录变化，只改后端的 PR 也能拿到前端预览。
#     已 push 后想补预览：pnpm vercel:preview [frontend|admin]。
#     dev 有分支保护，要更新 dev 站点就在合入 dev 的 PR 标题里加标记（合并提交会带上 PR 标题）。
#
# 依赖目录要和各包 package.json 的 workspace 依赖保持一致；
# 新增 workspace 依赖时同步改下面的 WATCH。
set -u

PROJECT="${1:-}"
REF="${VERCEL_GIT_COMMIT_REF:-}"

log() { echo "[ignore-build] project=${PROJECT:-?} ref=${REF:-?} $*"; }

case "$PROJECT" in
  frontend) WATCH=(packages/frontend packages/reply-renderer packages/shared vercel.web.json) ;;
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

# main：和该分支上次成功部署的提交比较。只有 diff 明确「无差异」(0) 才跳过；
# 有差异(1)、git 出错(其他码)、没有基准都构建。
build_if_watched_changed() {
  local base="${VERCEL_GIT_PREVIOUS_SHA:-}"
  if [[ -z "$base" ]] || ! git cat-file -e "${base}^{commit}" 2>/dev/null; then
    log "no base to compare -> build"
    exit 1
  fi
  if git diff --quiet "$base" HEAD -- "${WATCH[@]}" 2>/dev/null; then
    log "no changes in watched paths since ${base:0:7} -> skip"
    exit 0
  fi
  log "changes in watched paths since ${base:0:7} (or diff failed) -> build"
  exit 1
}

case "$REF" in
  main) build_if_watched_changed ;;
  sync/*)
    log "sync branch -> skip"
    exit 0
    ;;
esac

# 其他分支：默认不构建，看最后一个提交信息里的预览标记。
# 读不到提交信息时按「没有标记」处理（跳过），需要预览可再推一次带标记的提交。
MSG="$(git log -1 --format=%B HEAD 2>/dev/null || true)"
shopt -s nocasematch
if [[ "$MSG" == *"[preview]"* || "$MSG" == *"[preview:${PROJECT}]"* ]]; then
  log "preview marker found -> build"
  exit 1
fi
log "no preview marker (add [preview] or run pnpm vercel:preview) -> skip"
exit 0
