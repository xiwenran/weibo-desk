import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { resolveDataDirectory } from "@/server/acp/env";
import { InvalidParamsError } from "@/server/weibo/errors";
import type { BloggerPost, ExportDiscussionEntry } from "./types";

const SETTINGS_FILE_NAME = "export-settings.json";
const MAX_SCAN_DIRS = 40;
const SKIPPED_DIR_NAMES = new Set([
  "node_modules",
  "attachments",
  "assets",
  "media",
  "images",
  "templates",
]);

export interface ObsidianTargetOption {
  label: string;
  relativeDir: string;
}

export interface NotesExportSettings {
  notesRoot: string;
  lastTargetDir: string;
  agentReadEnabled: boolean;
  readExcludedDirs: string[];
}

const MAX_EXCLUDED_DIRS = 50;

export function normalizeReadExcludedDirs(raw: unknown): string[] {
  const items = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[\n,，]+/)
      : [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const cleaned = item
      .trim()
      .replace(/\\/g, "/")
      .replace(/^\/+|\/+$/g, "");
    if (!cleaned || cleaned === ".") continue;
    const segments = cleaned.split("/");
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
      throw new InvalidParamsError("排除目录路径不合法（禁止包含 .. 或隐藏目录）。");
    }
    const canonical = segments.join("/");
    const dedupKey = canonical.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    normalized.push(canonical);
    if (normalized.length >= MAX_EXCLUDED_DIRS) break;
  }
  return normalized;
}

export function isExcludedRelativePath(
  relativePosixPath: string,
  excludedDirs: readonly string[]
): boolean {
  if (excludedDirs.length === 0) return false;
  const cleaned = relativePosixPath
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!cleaned) return false;
  const lower = cleaned.toLowerCase();
  for (const dir of excludedDirs) {
    const lowerDir = dir.toLowerCase();
    if (lower === lowerDir || lower.startsWith(`${lowerDir}/`)) {
      return true;
    }
  }
  return false;
}

function defaultSettingsFilePath(): string {
  return path.join(resolveDataDirectory(), SETTINGS_FILE_NAME);
}

export function expandUserPath(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return "";
  if (trimmed === "~") return os.homedir();
  if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
    return path.join(os.homedir(), trimmed.slice(2));
  }
  return trimmed;
}

export function formatDisplayPath(absPath: string): string {
  const resolved = path.resolve(absPath);
  const home = path.resolve(os.homedir());
  if (resolved === home) return "~";
  if (resolved.startsWith(home + path.sep)) {
    return `~/${resolved.slice(home.length + 1).replace(/\\/g, "/")}`;
  }
  return resolved;
}

function validateNotesRoot(rawPath: string): string {
  const expanded = expandUserPath(rawPath);
  if (!expanded || expanded.includes("\0")) {
    throw new InvalidParamsError("笔记库根目录不能为空且不得包含非法字符。");
  }
  const abs = path.resolve(expanded);
  const root = path.parse(abs).root;
  const home = path.resolve(os.homedir());
  if (abs === root || abs === home) {
    throw new InvalidParamsError("请选择具体的笔记库子目录（不能直接设为系统根目录或用户主目录）。");
  }
  return abs;
}

function defaultAutoNotesRoot(): string {
  const obsidianDir = path.join(os.homedir(), "Obsidian");
  if (fs.existsSync(obsidianDir)) {
    return obsidianDir;
  }
  return path.join(os.homedir(), "Documents", "WeiboDeskNotes");
}

function readPersistedSettings(settingsFile?: string): Partial<NotesExportSettings> {
  const filePath = settingsFile ?? defaultSettingsFilePath();
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<NotesExportSettings> = {};
    if (typeof parsed.notesRoot === "string" && parsed.notesRoot.trim().length > 0) {
      out.notesRoot = parsed.notesRoot.trim();
    }
    if (typeof parsed.lastTargetDir === "string") {
      out.lastTargetDir = parsed.lastTargetDir.trim();
    }
    if (typeof parsed.agentReadEnabled === "boolean") {
      out.agentReadEnabled = parsed.agentReadEnabled;
    }
    if (Array.isArray(parsed.readExcludedDirs)) {
      try {
        out.readExcludedDirs = normalizeReadExcludedDirs(parsed.readExcludedDirs);
      } catch {
        out.readExcludedDirs = [];
      }
    }
    return out;
  } catch {
    return {};
  }
}

function writePersistedSettings(settings: NotesExportSettings, settingsFile?: string): void {
  const filePath = settingsFile ?? defaultSettingsFilePath();
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const suffix = randomBytes(2).toString("hex");
  const tempPath = path.join(dir, `.${path.basename(filePath)}.tmp-${process.pid}-${suffix}`);
  const fd = fs.openSync(tempPath, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(settings, null, 2) + "\n", "utf8");
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tempPath, filePath);
}

export function loadNotesExportSettings(
  overrideRoot?: string,
  settingsFile?: string
): NotesExportSettings {
  const persisted = readPersistedSettings(settingsFile);
  let notesRoot: string;
  if (overrideRoot && overrideRoot.trim().length > 0) {
    notesRoot = validateNotesRoot(overrideRoot);
  } else if (process.env.WEIBO_DESK_NOTES_DIR?.trim()) {
    notesRoot = validateNotesRoot(process.env.WEIBO_DESK_NOTES_DIR);
  } else if (persisted.notesRoot) {
    try {
      notesRoot = validateNotesRoot(persisted.notesRoot);
    } catch {
      notesRoot = defaultAutoNotesRoot();
    }
  } else {
    notesRoot = defaultAutoNotesRoot();
  }

  let lastTargetDir = "";
  if (typeof persisted.lastTargetDir === "string" && persisted.lastTargetDir.length > 0) {
    try {
      lastTargetDir = resolveSafeTargetDir(notesRoot, persisted.lastTargetDir).relativeDir;
    } catch {
      lastTargetDir = "";
    }
  }

  const agentReadEnabled =
    typeof persisted.agentReadEnabled === "boolean" ? persisted.agentReadEnabled : true;
  const readExcludedDirs = Array.isArray(persisted.readExcludedDirs)
    ? persisted.readExcludedDirs
    : [];

  return { notesRoot, lastTargetDir, agentReadEnabled, readExcludedDirs };
}

export function saveNotesExportSettings(
  patch: {
    notesRoot?: string;
    lastTargetDir?: string;
    agentReadEnabled?: boolean;
    readExcludedDirs?: string[];
  },
  settingsFile?: string
): NotesExportSettings {
  const current = loadNotesExportSettings(undefined, settingsFile);
  const nextRoot =
    patch.notesRoot !== undefined ? validateNotesRoot(patch.notesRoot) : current.notesRoot;
  let nextLastDir = current.lastTargetDir;
  if (patch.lastTargetDir !== undefined) {
    nextLastDir = resolveSafeTargetDir(nextRoot, patch.lastTargetDir).relativeDir;
  } else if (nextRoot !== current.notesRoot) {
    nextLastDir = "";
  }
  const nextReadEnabled =
    typeof patch.agentReadEnabled === "boolean"
      ? patch.agentReadEnabled
      : current.agentReadEnabled;
  const nextExcludedDirs =
    patch.readExcludedDirs !== undefined
      ? normalizeReadExcludedDirs(patch.readExcludedDirs)
      : current.readExcludedDirs;
  const next: NotesExportSettings = {
    notesRoot: nextRoot,
    lastTargetDir: nextLastDir,
    agentReadEnabled: nextReadEnabled,
    readExcludedDirs: nextExcludedDirs,
  };
  writePersistedSettings(next, settingsFile);
  return next;
}

export function resolveNotesRoot(overrideRoot?: string, settingsFile?: string): string {
  return loadNotesExportSettings(overrideRoot, settingsFile).notesRoot;
}

/** Alias kept for backwards compatibility with existing callers/tests. */
export const resolveObsidianRoot = resolveNotesRoot;

function isInboxDirName(relativeDir: string): boolean {
  const leaf = relativeDir.split("/").pop() ?? "";
  return /^(?:收件箱|inbox)$/i.test(leaf);
}

/**
 * Dynamically scans up to two levels of visible folders under the configured notes root
 * without hardcoding any user-specific vault layout.
 */
export function listObsidianTargetDirs(
  overrideRoot?: string,
  settingsFile?: string
): ObsidianTargetOption[] {
  const root = resolveNotesRoot(overrideRoot, settingsFile);
  const results: ObsidianTargetOption[] = [
    { label: "笔记库根目录（直接保存）", relativeDir: "" },
  ];
  if (!fs.existsSync(root)) {
    return results;
  }

  const scanned: ObsidianTargetOption[] = [];
  const readVisibleSubdirs = (dir: string): string[] => {
    try {
      return fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((entry) => {
          if (!entry.isDirectory()) return false;
          if (entry.name.startsWith(".") || entry.name.startsWith("_")) return false;
          if (SKIPPED_DIR_NAMES.has(entry.name.toLowerCase())) return false;
          return true;
        })
        .map((entry) => entry.name)
        .sort((a, b) => a.localeCompare(b, "zh-CN"));
    } catch {
      return [];
    }
  };

  const level1 = readVisibleSubdirs(root);
  for (const dir1 of level1) {
    if (scanned.length >= MAX_SCAN_DIRS) break;
    scanned.push({ label: dir1, relativeDir: dir1 });

    const level2 = readVisibleSubdirs(path.join(root, dir1));
    for (const dir2 of level2) {
      if (scanned.length >= MAX_SCAN_DIRS) break;
      const rel = path.posix.join(dir1, dir2);
      scanned.push({ label: `${dir1} / ${dir2}`, relativeDir: rel });
    }
  }

  // Float conventional Inbox / 收件箱 folders to the top of the scanned list if present.
  scanned.sort((a, b) => {
    const aInbox = isInboxDirName(a.relativeDir) ? 0 : 1;
    const bInbox = isInboxDirName(b.relativeDir) ? 0 : 1;
    if (aInbox !== bInbox) return aInbox - bInbox;
    return a.relativeDir.localeCompare(b.relativeDir, "zh-CN");
  });

  return [...results, ...scanned];
}

export function resolveSafeTargetDir(
  notesRoot: string,
  rawTargetDir?: string
): { absDir: string; relativeDir: string } {
  const absRoot = path.resolve(notesRoot);
  const relRaw = (rawTargetDir ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "");
  if (!relRaw || relRaw === ".") {
    return { absDir: absRoot, relativeDir: "" };
  }

  const segments = relRaw.split("/");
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

  const absDir = path.resolve(absRoot, relRaw);
  if (absDir !== absRoot && !absDir.startsWith(absRoot + path.sep)) {
    throw new InvalidParamsError("目标目录必须位于已配置的笔记库根目录内。");
  }
  return { absDir, relativeDir: relRaw };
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
  /** Relative folder under the configured notes root ("" writes directly into notes root). */
  targetDir?: string;
  /** Optional custom Markdown body edited/confirmed by the user in the preview dialog. */
  customMarkdown?: string;
  /** Whether to append the original Weibo excerpt block when customMarkdown is not overriding it. */
  includeOriginal?: boolean;
  /** Optional override for notes root directory (also used by tests). */
  obsidianRoot?: string;
  /** Test-only override for export-settings.json path. */
  settingsFile?: string;
  /** Legacy test-only override for writing directly into a single temp directory. */
  inboxDir?: string;
  now?: Date;
}

export interface ExportDiscussionResult {
  fileName: string;
  filePath: string;
  relativePath: string;
  notesRoot: string;
  displayRoot: string;
  displayPath: string;
}

/**
 * Deterministic, explicitly user-confirmed write into <notesRoot>/<targetDir>/.
 * Uses temp file + fsync + rename and never overwrites an existing file.
 */
export function exportDiscussionToObsidianInbox(
  input: ExportDiscussionInput
): ExportDiscussionResult {
  const validEntries = input.entries
    .map((entry) => ({ role: entry.role, text: entry.text.trim() }))
    .filter((entry) => entry.text.length > 0);
  const customBody = typeof input.customMarkdown === "string" ? input.customMarkdown.trim() : "";

  if (!customBody && validEntries.length === 0 && !input.post) {
    throw new InvalidParamsError("当前没有可导出的讨论内容或微博原文。");
  }

  let notesRoot: string;
  let absDir: string;
  let relativeDir: string;
  let shouldRememberSelection = false;
  if (input.inboxDir && input.inboxDir.trim().length > 0) {
    notesRoot = path.resolve(input.inboxDir);
    absDir = notesRoot;
    relativeDir = "";
  } else {
    notesRoot = resolveNotesRoot(input.obsidianRoot, input.settingsFile);
    const resolved = resolveSafeTargetDir(notesRoot, input.targetDir);
    absDir = resolved.absDir;
    relativeDir = resolved.relativeDir;
    shouldRememberSelection = !input.obsidianRoot || Boolean(input.settingsFile);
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

  const isInbox = relativeDir === "" || isInboxDirName(relativeDir);
  const lines: string[] = [
    "---",
    `title: ${quoteYaml(baseTitle)}`,
    `date: ${dateYmd}`,
    `created_at: ${quoteYaml(formatDateTime(now))}`,
    `source: weibo-desk`,
    `status: ${isInbox ? "inbox-draft" : "draft"}`,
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

  if (shouldRememberSelection) {
    try {
      saveNotesExportSettings({ notesRoot, lastTargetDir: relativeDir }, input.settingsFile);
    } catch {
      // Saving preference should never fail an already completed note write.
    }
  }

  const relativePath = relativeDir ? `${relativeDir}/${fileName}` : fileName;
  const displayRoot = formatDisplayPath(notesRoot);
  return {
    fileName,
    filePath: targetPath,
    relativePath,
    notesRoot,
    displayRoot,
    displayPath: formatDisplayPath(targetPath),
  };
}
