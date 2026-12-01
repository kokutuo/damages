#!/usr/bin/env sh

# GitHub Pages 部署脚本：构建后将 dist 强制推送到 gh-pages 分支
# 依赖本机已配置可访问该仓库的 SSH 密钥

set -e

# 配置集中维护，避免分支名/远端地址散落在命令中
REMOTE="git@github.com:kokutuo/damages.git"
BRANCH="gh-pages"

# 构建项目
npm run build

# 进入构建目录
cd dist

# 清理上次部署残留的 .git，保证每次都基于全新仓库发布
# （否则重复执行时旧 .git 的分支名/历史会干扰后续推送）
rm -rf .git

# 初始化 Git，并显式创建 gh-pages 分支
# 不依赖 git 的 init.defaultBranch（不同版本默认可能是 master 或 main）
git init
git checkout -b "$BRANCH" 2>/dev/null || git branch -m "$BRANCH"
git add -A
git commit -m 'deploy'

# 通过 SSH 强制推送到 gh-pages 分支
git push -f "$REMOTE" "$BRANCH:$BRANCH"

cd -
