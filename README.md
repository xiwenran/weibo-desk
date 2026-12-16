<h1 align="center"><img src="src-tauri/icons/128x128.png" width="56" alt=""> Weibo Desk</h1>

<p align="center">基于 <a href="https://github.com/someblue/weibo-im">someblue/weibo-im</a> 二次定制的微博桌面客户端：保留私信与群聊，新增关注博主动态阅读、隔离 ACP AI 讨论与两步确认 Markdown 笔记归档。</p>
<p align="center"><a href="#致谢与上游声明">致谢</a> · <a href="#相对上游的新增特性">新增特性</a> · <a href="#本地运行与打包">本地运行与打包</a> · <a href="#安全与自用边界">安全边界</a></p>

## 致谢与上游声明

本项目基于 [@someblue](https://github.com/someblue) 开源的 **[someblue/weibo-im](https://github.com/someblue/weibo-im)**（MIT 许可）进行二次开发，完整保留原仓库的 [LICENSE](LICENSE) 与全部提交历史。

非常感谢原作者在官方 WebView 登录、私信与群聊本地同步、以及本机 ACP Agent 接入上的扎实架构设计，让本次面向「阅读关注博主 + AI 深度讨论 + 笔记沉淀」的桌面扩展得以快速落地。

若你只需要稳定、带官方预编译安装包与自动更新的微博私信/群聊桌面端，请优先使用上游原版 [someblue/weibo-im](https://github.com/someblue/weibo-im)。

## 相对上游的新增特性

### 1. 关注博主动态流与评论区
- **定向关注**：支持粘贴微博主页链接（如 `https://www.weibo.com/u/<uid>`）或直接输入 UID 添加想跟进的博主，本机 SQLite 缓存动态记录。
- **低频手动刷新**：不挂高频后台爬虫，按需手动刷新与向下分页续拉，贴近日常人工浏览节奏。
- **完整阅读体验**：支持主微博与转发原博长文展开、热门评论及楼中楼展开；点击微博短链或原博链接在软件内独立只读窗口打开，不跳外部浏览器。

### 2. 隔离 ACP 讨论与防提示词注入
- **复用本机 Agent 订阅**：沿用原版 ACP 协议，可调用本机已安装的 `Google Antigravity`、`Claude Code`、`Codex` 等 CLI。
- **隔离运行目录**：对 `Google Antigravity` 默认传入 `--app-data-dir weibo-desk --include-default-customizations=false --sandbox`，复用登录态但不写入日常 CLI 会话历史。
- **只读与防注入防线**：点击单条微博「带入讨论」时，仅向服务端传递只读 `postId` 指针并由随包只读 CLI `weibo-im feed` 读取正文与评论；权限网关自动拦截 `edit`/`delete`/`move` 及针对本地笔记库或破坏性 Shell 命令的请求。

### 3. 两步确认 Markdown / Obsidian 归档
- 侧栏产生 Agent 回复后，可打开「归档预览与确认」弹窗，自由切换「最新整理结论 / 完整讨论记录」、勾选是否附带原微博摘录与链接，并直接编辑正文。
- **通用笔记库支持**：弹窗内可随时配置任意本地 Markdown 目录（兼容 Obsidian、Logseq 或普通文件夹；也支持环境变量 `WEIBO_DESK_NOTES_DIR` 覆盖）。未配置时若本机存在 `~/Obsidian` 会自动选用，否则默认 `~/Documents/WeiboDeskNotes`。
- **动态目录扫描**：自动读取所选根目录下的前两级可见子目录并记住上次保存位置，点击「确认写入」后才以临时文件 + `fsync` + `rename` 原子落盘，绝不覆写已有文件。

### 4. 界面与 macOS 桌面体验
- 三色轻量布局、可折叠左侧栏、仅在 56px 顶栏接缝处响应分栏拖拽（避免滑动正文时误触发调宽）。
- macOS 原生 `Overlay` 一体顶栏、定制 `Weibo Desk` 菜单栏与应用图标，并清空了上游自动更新源以防误覆盖自编译版本。

## 本地运行与打包

> 当前仓库不提供预编译公证安装包，欢迎直接从源码运行或本机自行打包。

### 环境要求
- Node.js `>= 22.5`（打包桌面端时需**静态链接** Node，即 `node -p "process.config.variables.node_shared"` 输出 `false`；如使用 Homebrew 动态链接版，请改用 nvm 或官方安装包版 Node）
- Rust 工具链（用于构建 Tauri 2 桌面壳）

### 开发模式
```bash
npm install
npm run dev
```

### 运行核心测试
```bash
./node_modules/.bin/tsc --noEmit
./node_modules/.bin/vitest run tests/acp/ tests/feed/ tests/cli/
```

### 打包 macOS 桌面应用
```bash
# 如本机默认是 Homebrew Node，请先切换到静态链接版 Node
node -p "process.config.variables.node_shared"   # 需为 false
node scripts/build-desktop.mjs
```

打包产物位于 `src-tauri/target/release/bundle/macos/Weibo Desk.app`（ad-hoc 本机签名）。

## 安全与自用边界

- **本地优先**：微博登录 Cookie、聊天与博主动态缓存、笔记归档配置均仅保存在本机应用数据目录，不经过任何第三方中转服务器。
- **合理使用**：本项目面向个人低频阅读与学习讨论，请遵守平台服务条款，勿将其改作高频批量抓取或自动化营销工具。
- **使用在线模型须知**：在侧栏向 AI Agent 提问时，你主动带入讨论的微博与对话内容会经由你所选的本机 CLI 发送至对应模型服务商。

## 许可证

本项目沿用上游 [MIT 许可证](LICENSE)（原始版权归 `someblue` 所有，二次扩展部分同样以 MIT 许可开放）。
