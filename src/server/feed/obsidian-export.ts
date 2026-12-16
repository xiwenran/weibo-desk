import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { InvalidParamsError } from "@/server/weibo/errors";
import type { BloggerPost, ExportDiscussionEntry } from "./types";

const DEFAULT_TARGET_REL = "收件箱";

export interface ObsidianTargetOption {
  label: string;
  relativeDir: string;
}

export function resolveObsidianRoot(overrideRoot?: string): string {
  if (overrideRoot && overrideRoot.trim().length > 0) {
    return path.resolve(overrideRoot);
  }
  return path.join(os.homedir(), "Obsidian");
}

/**
 * Lists safe existing folders under ~/Obsidian so the confirmation dialog can pick
 * inbox, idea bank, source materials, or a specific project folder.
 */
export function listObsidianTargetDirs(overrideRoot?: string): ObsidianTargetOption[] {
  const root = resolveObsidianRoot(overrideRoot);
  const candidates: ObsidianTargetOption[] = [
    { label: "收件箱（待后续沉淀）", relativeDir: "收件箱" },
    { label: "PersonalWiki / 想法库", relativeDir: "PersonalWiki/想法库" },
    { label: "PersonalWiki / 来源资料", relativeDir: "PersonalWiki/来源资料" },
    { label: "PersonalWiki / 公众号草稿", relativeDir: "PersonalWiki/公众号草稿" },
    { label: "PersonalWiki / 分享", relativeDir: "PersonalWiki/分享" },
  ];
  const results: ObsidianTargetOption[] = [];
  const seen = new Set<string>();

  for (const item of candidates) {
    const abs = path.join(root, item.relativeDir);
    if (item.relativeDir === DEFAULT_TARGET_REL || fs.existsSync(abs)) {
      results.push(item);
      seen.add(item.relativeDir);
    }
  }

  // Also surface concrete project sub-folders under PersonalWiki/项目 if present.
  const projectsDir = path.join(root, "PersonalWiki", "项目");
  if (fs.existsSync(projectsDir)) {
    try {
      const entries = fs.readdirSync(projectsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name.startsWith("_")) continue;
        const rel = path.posix.join("PersonalWiki/项目", entry.name);
        if (!seen.has(rel)) {
          results.push({ label: `项目 / ${entry.name}`, relativeDir: rel });
          seen.add(rel);
        }
        if (results.length >= 24) break;
      }
    } catch {
      // Ignore unreadable directories.
    }
  }

  return results;
}

function resolveSafeTargetDir(obsidianRoot: string, rawTargetDir?: string): { absDir: string; relativeDir: string } {
  const relRaw = (rawTargetDir ?? DEFAULT_TARGET_REL).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  const relativeDir = relRaw || DEFAULT_TARGET_REL;
  const segments = relativeDir.split("/");
  if (
    segments.some(
      (seg) =>
        seg.length === 0 ||
        seg === "." ||
        seg === ".." ||
        seg.startsWith(".") ||
        seg.includes("\0")
    )
  ) {
    throw new InvalidParamsError("目标目录路径不合法（禁止包含 .. 或隐藏目录）。");
  }
  const absRoot = path.resolve(obsidianRoot);
  const absDir = path.resolve(absRoot, relativeDir);
  if (absDir !== absRoot && !absDir.startsWith(absRoot + path.sep)) {
    throw new InvalidParamsError("目标目录必须位于 ~/Obsidian/ 内。");
  }
  return { absDir, relativeDir };
}

function sanitizeFilenameSegment(raw: string): string {
  const cleaned = raw
    .replace(/[\\/:*?"<>|\r\n\t]+/g, " ")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
  return cleaned || "未命名讨论";
}

function formatDateYmd(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatDateTime(date: Date): string {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${formatDateYmd(date)} ${hh}:${mm}`;
}

function quoteYaml(value: string): string {
  return JSON.stringify(value.replace(/[\r\n]+/g, " ").trim());
}

export interface ExportDiscussionInput {
  title: string;
  entries: ExportDiscussionEntry[];
  post?: BloggerPost | null;
  /** Relative folder under ~/Obsidian (defaults to "收件箱"). */
  targetDir?: string;
  /** Optional custom Markdown body edited/confirmed by the user in the preview dialog. */
  customMarkdown?: string;
  /** Whether to append the original Weibo excerpt block when customMarkdown is not overriding it. */
  includeOriginal?: boolean;
  /** Test-only override for ~/Obsidian root directory. */
  obsidianRoot?: string;
  /** Legacy test-only override for writing directly into a single temp inbox directory. */
  inboxDir?: string;
  now?: Date;
}

export interface ExportDiscussionResult {
  fileName: string;
  filePath: string;
  relativePath: string;
}

/**
 * Deterministic, explicitly user-confirmed write into ~/Obsidian/<targetDir>/.
 * Uses temp file + fsync + rename and never overwrites an existing file.
 */
export function exportDiscussionToObsidianInbox(input: ExportDiscussionInput): ExportDiscussionResult {
  const validEntries = input.entries
    .map((entry) => ({ role: entry.role, text: entry.text.trim() }))
    .filter((entry) => entry.text.length > 0);
  const customBody = typeof input.customMarkdown === "string" ? input.customMarkdown.trim() : "";

  if (!customBody && validEntries.length === 0 && !input.post) {
    throw new InvalidParamsError("当前没有可导出的讨论内容或微博原文。");
  }

  let absDir: string;
  let relativeDir: string;
  if (input.inboxDir && input.inboxDir.trim().length > 0) {
    absDir = path.resolve(input.inboxDir);
    relativeDir = DEFAULT_TARGET_REL;
  } else {
    const resolved = resolveSafeTargetDir(resolveObsidianRoot(input.obsidianRoot), input.targetDir);
    absDir = resolved.absDir;
    relativeDir = resolved.relativeDir;
  }

  if (!fs.existsSync(absDir)) {
    fs.mkdirSync(absDir, { recursive: true });
  }

  const now = input.now ?? new Date();
  const dateYmd = formatDateYmd(now);
  const baseTitle =
    input.title.trim() ||
    (input.post ? `${input.post.authorName}-${input.post.textRaw.slice(0, 20)}` : "微博讨论");
  const safeSlug = sanitizeFilenameSegment(baseTitle);
  const suffix = randomBytes(2).toString("hex");
  const fileName = `${dateYmd}-微博讨论-${safeSlug}-${suffix}.md`;
  const targetPath = path.join(absDir, fileName);

  if (path.dirname(path.resolve(targetPath)) !== path.resolve(absDir)) {
    throw new InvalidParamsError("非法导出文件名。");
  }
  if (fs.existsSync(targetPath)) {
    throw new InvalidParamsError("目标文件已存在，请重试。");
  }

  const lines: string[] = [
    "---",
    `title: ${quoteYaml(baseTitle)}`,
    `date: ${dateYmd}`,
    `created_at: ${quoteYaml(formatDateTime(now))}`,
    `source: weibo-desk`,
    `status: ${relativeDir === DEFAULT_TARGET_REL ? "inbox-draft" : "draft"}`,
  ];
  if (input.post) {
    lines.push(`blogger: ${quoteYaml(input.post.authorName)}`);
    lines.push(`blogger_uid: ${quoteYaml(input.post.uid)}`);
    lines.push(`post_id: ${quoteYaml(input.post.postId)}`);
    lines.push(`source_url: ${quoteYaml(input.post.sourceUrl)}`);
  }
  lines.push("tags: [微博讨论, 待沉淀]");
  lines.push("---", "");
  lines.push(`# ${baseTitle}`, "");

  const includeOriginal = input.includeOriginal !== false;
  if (includeOriginal && input.post) {
    const body = input.post.longText || input.post.textRaw;
    lines.push("## 原微博摘录", "");
    lines.push(`- 博主：${input.post.authorName}（UID: \`${input.post.uid}\`）`);
    lines.push(`- 原文链接：${input.post.sourceUrl}`);
    if (input.post.createdAtText) {
      lines.push(`- 发布时间：${input.post.createdAtText}`);
    }
    lines.push("", "```text", body, "```", "");
    if (input.post.retweet) {
      lines.push("### 转发原博", "");
      lines.push(`- 原博主：${input.post.retweet.authorName}`);
      lines.push(`- 原链接：${input.post.retweet.sourceUrl}`, "");
      lines.push("```text", input.post.retweet.longText || input.post.retweet.text, "```", "");
    }
  }

  if (customBody) {
    lines.push("## 整理总结", "", customBody, "");
  } else if (validEntries.length > 0) {
    lines.push("## 讨论与分析记录", "");
    for (const entry of validEntries) {
      lines.push(entry.role === "user" ? "### 我" : "### Agent", "");
      lines.push(entry.text, "");
    }
  }

  const content = lines.join("\n");
  const tempPath = path.join(absDir, `.${fileName}.tmp-${process.pid}-${suffix}`);
  const fd = fs.openSync(tempPath, "wx", 0o644);
  try {
    fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tempPath, targetPath);

  return {
    fileName,
    filePath: targetPath,
    relativePath: `${relativeDir}/${fileName}`,
  };
}
