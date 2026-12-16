# Weibo Desk 项目维护说明

本项目基于 MIT 开源项目 [someblue/weibo-im](https://github.com/someblue/weibo-im) 进行个人定制扩展，完整保留原仓库的 `LICENSE`（`Copyright (c) 2026 someblue`）及全部提交历史。

## 相对上游的增量改造

1. **关注博主动态与评论**：
   - 新增 SQLite 表 `followed_bloggers`、`blogger_posts`（`src/server/store/db.ts`）。
   - 新增服务端模块 `src/server/feed/` 与 API `src/app/api/feed/`（支持主页链接/UID 添加博主、低频手动刷新、向下翻页续拉、主微博与转发原博长文展开、热门评论与楼中楼展开）。
   - 新增只读 CLI 子命令 `weibo-im feed <bloggers|posts|post|comments>`（`src/cli/commands/feed.ts`）。
2. **ACP 隔离与安全防线**：
   - `src/server/acp/local-agents.ts` 为 `Google Antigravity` 启用 `--app-data-dir weibo-desk --include-default-customizations=false --sandbox`，与日常 `agy` 历史目录完全隔离。
   - `src/server/acp/process.ts` 自动拦截写文件（`edit`/`delete`/`move`）及高危或指向 Obsidian 的命令请求。
   - `src/server/acp/context.ts` 在服务端静默注入只读 `<weibo-desk-post id="..." />` 指针，输入框仅显示干净引用芯片。
3. **两步确认写入 Obsidian**：
   - `src/server/feed/obsidian-export.ts` 与 `src/components/feed/ExportObsidianDialog.tsx`：先在弹窗内预览/微调内容并选择目标目录，用户点击「确认写入」后才原子落盘，禁止路径穿越和覆写已有文件。
4. **桌面体验与视觉统一**：
   - 对齐 Echo 三色去线（`#F6F7F9` / `#FFFFFF` / `#07C160`）与四档整数字号（11 / 12 / 13 / 15px）。
   - 融合 macOS `Overlay` 一体顶栏、定制 `Weibo Desk` 中文菜单栏、替换白底红橙极简图标、支持软件内独立只读预览窗（`open_weibo_preview`）及顶栏接缝专属调宽。

## 常用维护命令

### 运行核心测试

```bash
cd ~/weibo-desk
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run tests/acp/ tests/feed/ tests/cli/
```

### 正式打包与安装（必须使用静态链接 Node >= 22.5）

```bash
cd ~/weibo-desk
export PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH"
node -p "process.config.variables.node_shared"   # 必须输出 false
node scripts/build-desktop.mjs
ditto "src-tauri/target/release/bundle/macos/Weibo Desk.app" "/Applications/Weibo Desk.app"
codesign --verify --deep --strict "/Applications/Weibo Desk.app"
```

### 同步上游私信修复

```bash
cd ~/weibo-desk
git fetch upstream
git log HEAD..upstream/main --oneline
```
