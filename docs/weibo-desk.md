# Weibo Desk 项目维护说明

本项目基于 MIT 开源项目 [someblue/weibo-im](https://github.com/someblue/weibo-im) 进行二次定制扩展，完整保留原仓库的 `LICENSE`（`Copyright (c) 2026 someblue`）及全部提交历史。

## 相对上游的增量改造

1. **博主动态与评论（默认首页）**：
   - 新增 SQLite 表 `followed_bloggers`、`blogger_posts`（`src/server/store/db.ts`）；左侧顶部 Tab 默认居首为「博主动态」，未登录或会话过期时提供直接登录入口，点击侧栏群聊消息引用自动切回「私信群聊」。
   - 新增服务端模块 `src/server/feed/` 与 API `src/app/api/feed/`（支持主页链接/UID 添加博主、低频手动刷新、向下翻页续拉、主微博与转发原博长文展开、热门评论与楼中楼展开）。
   - 完整解析微博 `url_struct`（零迁移从 `raw_json` 派生），将 `http://*.sinaimg.cn` 升级为 `https://` 复用本地图片代理 `/api/avatar`，图片短链直走应用内灯箱秒开（列表缩略图 `bmiddle`、灯箱 `large`），补齐转发原博与评论配图及普通短链真实标题直达 `long_url`。
   - 新增只读 CLI 子命令 `weibo-im feed <bloggers|posts|post|comments>`（`src/cli/commands/feed.ts`）。
2. **ACP 隔离、持久化缓存与防注入防线**：
   - `src/server/acp/local-agents.ts` 为 `Google Antigravity` 启用 `--app-data-dir weibo-desk --include-default-customizations=false --sandbox`，与日常 `agy` 历史目录隔离。
   - `src/server/acp/options-cache.ts` 按 `agentId + resolutionFingerprint` 将模型目录与各模型思考档原子持久化到数据目录 `agent-options-cache.json`（CLI 升级自动失效、真实会话与切模型顺风车回写、旧模型失效自愈并支持手动强刷）。
   - `src/server/acp/transcript-cache.ts` 将会话流式文本压缩原子落盘至 `agent-transcripts/<sessionId>.json`，翻看历史走 `?snapshot=1` 零进程秒开，追问时按需唤醒进程。
   - `src/server/acp/process.ts` 自动拦截写文件（`edit`/`delete`/`move`）、工作区外直读（`read`），并对终端命令（`execute`）采用默认拒绝白名单，仅放行单条只读 `weibo-im` 命令（`whoami`/`contacts`/`messages`/`search`/`feed`/`notes`，不含 `image`/`watch`/`--server`/拼接变形），保留个人联网研究能力；`src/cli/discovery.ts` 强制 `--server` 与 `WEIBO_IM_SERVER` 仅限回环地址；`src/components/agent/AgentMarkdown.tsx` 拦截外部 Markdown 图片自动加载；`resources/agent-workspace/AGENTS.md` 内置中文结论先行、标准 Markdown 排版与受控只读检索规则。
   - `src/server/acp/context.ts` 在服务端静默注入只读 `<weibo-desk-post id="..." />` 指针，`src/client/agent/transcript.ts` 的 `stripInjectedContext()` 同步剥离该前缀，避免历史回放裸露系统指令。
3. **受控只读笔记库检索 + 两步确认归档**：
   - `src/server/notes/reader.ts`、`src/app/api/notes/*` 与 `src/cli/commands/notes.ts`：
     - 复用 `export-settings.json` 中的 `notesRoot` 作为唯一真源，新增 `agentReadEnabled` 开关与 `readExcludedDirs` 精确前缀排除目录；通过 `fs.realpathSync()` 防路径穿越和软链接逃逸，仅允许 `.md` / `.markdown`，强制跳过隐藏目录并设服务端硬限额。
     - `weibo-im notes <status|tree|search|read>` 让所有 ACP Agent 均可受控只读检索本地知识库；所有 `/api/notes/*` 与配置/写入路由均启用同源校验。
   - `src/server/feed/obsidian-export.ts`、`src/app/api/feed/export-obsidian/route.ts` 与 `src/components/feed/ExportObsidianDialog.tsx`：
     - 笔记库根目录、只读开关与排除子目录持久化在应用数据目录 `export-settings.json`（支持 `WEIBO_DESK_NOTES_DIR` 环境变量覆盖；未配置时若本机存在 `~/Obsidian` 则默认选用，否则默认 `~/Documents/WeiboDeskNotes`）。
     - 实时扫描所选根目录前两级非隐藏文件夹并记住上次选中的目标目录，弹窗预览/微调后经用户点击「确认写入」原子落盘，禁止路径穿越和覆写已有文件。
4. **桌面体验与视觉统一**：
   - 三色极简视觉（`#F6F7F9` / `#FFFFFF` / `#07C160`）与四档整数字号（11 / 12 / 13 / 15px）；Agent 回答采用无框文档流排版、单行细竖线过程折叠条与清晰的 Markdown 标题层级。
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
