# Weibo Desk Roadmap

## 已上线基线
- ✅ **v0.4.0 (`705b499`)**：私信群聊保留 + 关注博主动态默认首页 + `url_struct` 短链与灯箱秒开 + ACP 隔离（`--app-data-dir weibo-desk`）与模型/历史双持久化 + 受控只读笔记检索与两步确认 Obsidian 归档。

## 待排期迭代
- ⏳ **统一「设置」中心模块**（2026-12-19 新增需求，对标 `Reddit Desk`）：
  - 在左下角收束为统一「设置」弹窗，集中管理：
    1. **轻量 API 与辅助模型配置**：支持配置外部 OpenAI 兼容轻量 API（如 Gemini / DeepSeek），用于低成本外文博/长文快速翻译或摘要，密钥以 `0600` 隔离存本机、不透传给 Agent 子进程，并配本地 SQLite 译文缓存防重复消耗。
    2. **笔记库与归档边界**：把目前散落在弹窗里的 `notesRoot`、`agentReadEnabled`、`readExcludedDirs` 集中到设置页统一维护（沿用 `export-settings.json` 唯一真源）。
    3. **账号与安全面板**：统一收纳微博账号重登/退出、本机 ACP Agent 列表与安全边界说明。
- ⏳ **安全基线对齐（按 `AI-Agent与本地工具安全设计规范` 补齐）**：
  - 落地 Tauri IPC 进程级随机 Bearer 令牌保护本机写接口；补齐笔记写入侧对称 `realpath` 与排除目录校验；审批弹窗展示原始命令。
