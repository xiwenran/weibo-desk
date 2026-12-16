# Weibo Desk 项目维护说明

本项目基于 MIT 开源项目 [someblue/weibo-im](https://github.com/someblue/weibo-im) 进行二次定制扩展，完整保留原仓库的 `LICENSE`（`Copyright (c) 2026 someblue`）及全部提交历史。

## 相对上游的增量改造

1. **关注博主动态与评论**：
   - 新增 SQLite 表 `followed_bloggers`、`blogger_posts`（`src/server/store/db.ts`）。
   - 新增服务端模块 `src/server/feed/` 与 API `src/app/api/feed/`（支持主页链接/UID 添加博主、低频手动刷新、向下翻页续拉、主微博与转发原博长文展开、热门评论与楼中楼展开）。
   - 新增只读 CLI 子命令 `weibo-im feed <bloggers|posts|post|comments>`（`src/cli/commands/feed.ts`）。
2. **ACP 隔离与安全防线**：
   - `src/server/acp/local-agents.ts` 为 `Google Antigravity` 启用 `--app-data-dir weibo-desk --include-default-customizations=false --sandbox`，与日常 `agy` 历史目录隔离。
   - `src/server/acp/process.ts` 自动拦截写文件（`edit`/`delete`/`move`）、破坏性命令以及指向本地笔记库根目录的 Shell 请求。
   - `src/server/acp/context.ts` 在服务端静默注入只读 `<weibo-desk-post id="..." />` 指针，输入框仅显示干净引用芯片。
3. **两步确认通用 Markdown 笔记库归档**：
   - `src/server/feed/obsidian-export.ts`、`src/app/api/feed/export-obsidian/route.ts` 与 `src/components/feed/ExportObsidianDialog.tsx`：
     - 笔记库根目录可配置并持久化在应用数据目录 `export-settings.json`（支持 `WEIBO_DESK_NOTES_DIR` 环境变量覆盖；未配置时若本机存在 `~/Obsidian` 则默认选用，否则默认 `~/Documents/WeiboDeskNotes`）。
     - 实时扫描所选根目录前两级非隐藏文件夹并记住上次选中的目标目录，弹窗预览/微调后经用户点击「确认写入」原子落盘，禁止路径穿越和覆写已有文件。
4. **桌面体验与视觉统一**：
   - 三色极简视觉（`#F6F7F9` / `#FFFFFF` / `#07C160`）与四档整数字号（11 / 12 / 13 / 15px）。
   - 融合 macOS `Overlay` 一体顶栏、定制 `Weibo Desk` 中文菜单栏、白底红橙极简图标、软件内独立只读预览窗（`open_weibo_preview`）及顶栏接缝专属调宽。

## 常用维护命令

### 运行核心测试

```bash
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run tests/acp/ tests/feed/ tests/cli/
```

### 正式打包与安装（必须使用静态链接 Node >= 22.5）

```bash
# 确保使用静态链接 Node（如 nvm 安装的 Node 22/24），避免 Homebrew node_shared=true
node -p "process.config.variables.node_shared"   # 必须输出 false
node scripts/build-desktop.mjs
ditto "src-tauri/target/release/bundle/macos/Weibo Desk.app" "/Applications/Weibo Desk.app"
codesign --verify --deep --strict "/Applications/Weibo Desk.app"
```

### 同步上游私信修复

```bash
git fetch upstream
git log HEAD..upstream/main --oneline
```
