#!/usr/bin/env bash
# 给当前分支补一次 Vercel 预览：推一个带预览标记的空提交（规则见 vercel-ignore-build.sh）。
#
# 用法（仓库根目录；子目录用 pnpm -w vercel:preview）：
#   pnpm vercel:preview            frontend 和 admin 都构建
#   pnpm vercel:preview frontend   只构建 frontend
#   pnpm vercel:preview admin      只构建 admin
#
# 预览连哪个后端沿用现有规则：PR 已打开时连 Railway pr-{n}，所以先开 PR 再触发。
set -euo pipefail

case "${1:-}" in
  "") MARK="[preview]" ;;
  frontend | admin) MARK="[preview:$1]" ;;
  *)
    echo "用法: pnpm vercel:preview [frontend|admin]" >&2
    exit 2
    ;;
esac

BRANCH="$(git rev-parse --abbrev-ref HEAD)"
case "$BRANCH" in
  HEAD)
    echo "当前不在任何分支上（detached HEAD），先切到要预览的分支" >&2
    exit 1
    ;;
  main | sync/*)
    echo "${BRANCH} 不用预览标记：main 按目录变化自动构建，sync/* 不构建" >&2
    exit 1
    ;;
  dev)
    echo "dev 不直接推空提交：在合入 dev 的 PR 标题里加 ${MARK}，或从 dev 切一个分支再运行本命令" >&2
    exit 1
    ;;
esac

# 空提交会把已暂存的改动一起提交进去，这里拦住，避免误提交
if ! git diff --cached --quiet; then
  echo "有已暂存（git add 过）的改动。请先正常提交，或在提交信息里直接加 ${MARK}" >&2
  exit 1
fi

git commit --allow-empty -m "chore: 触发 Vercel 预览 ${MARK}"
if git rev-parse --abbrev-ref --symbolic-full-name '@{u}' >/dev/null 2>&1; then
  git push
else
  git push -u origin HEAD
fi
echo "已推送 ${MARK}，Vercel 预览开始构建；链接见 PR 里的 Vercel 评论"
