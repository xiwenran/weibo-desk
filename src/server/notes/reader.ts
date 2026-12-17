import fs from "node:fs";
import path from "node:path";
import {
  formatDisplayPath,
  isExcludedRelativePath,
  loadNotesExportSettings,
  type NotesExportSettings,
} from "@/server/feed/obsidian-export";
import { InvalidParamsError, WeiboApiError } from "@/server/weibo/errors";

export class NotesReadForbiddenError extends WeiboApiError {
  constructor(message = "侧栏 Agent 的笔记库只读权限已关闭，请在「整理入库」弹窗中开启。") {
    super(message, 403, "NOTES_READ_DISABLED");
    this.name = "NotesReadForbiddenError";
  }
}

export class NotesNotFoundError extends WeiboApiError {
  constructor(message = "未找到对应的笔记或目录。") {
    super(message, 404, "NOTES_NOT_FOUND");
    this.name = "NotesNotFoundError";
  }
}

const ALLOWED_EXTENSIONS = new Set([".md", ".markdown"]);
const SKIPPED_DIR_NAMES = new Set(["node_modules"]);

export const NOTES_TREE_DEFAULT_DEPTH = 2;
export const NOTES_TREE_MAX_DEPTH = 4;
export const NOTES_TREE_DEFAULT_LIMIT = 100;
export const NOTES_TREE_MAX_LIMIT = 200;
export const NOTES_MAX_SCAN_NODES = 5000;

export const NOTES_SEARCH_DEFAULT_LIMIT = 20;
export const NOTES_SEARCH_MAX_LIMIT = 30;
export const NOTES_SEARCH_MAX_QUERY_LEN = 200;
export const NOTES_SEARCH_MAX_FILES = 2000;
export const NOTES_SEARCH_MAX_FILE_BYTES = 1 * 1024 * 1024;
export const NOTES_SEARCH_MAX_TOTAL_BYTES = 32 * 1024 * 1024;
export const NOTES_SEARCH_MAX_SNIPPET_LEN = 240;

export const NOTES_READ_DEFAULT_MAX_LINES = 300;
export const NOTES_READ_MAX_LINES = 500;
export const NOTES_READ_MAX_BYTES = 32 * 1024;
export const NOTES_READ_MAX_FILE_BYTES = 2 * 1024 * 1024;

export interface NotesReaderOptions {
  overrideRoot?: string;
  settingsFile?: string;
}

export interface NotesStatusResult {
  enabled: boolean;
  displayRoot: string;
  exists: boolean;
  excludedDirs: string[];
  markdownCount: number;
  truncated: boolean;
}

export interface NotesTreeEntry {
  path: string;
  name: string;
  kind: "dir" | "file";
  size?: number;
  mtimeMs?: number;
}

export interface NotesTreeResult {
  displayRoot: string;
  dir: string;
  depth: number;
  count: number;
  truncated: boolean;
  entries: NotesTreeEntry[];
}

export interface NotesSearchHit {
  path: string;
  line: number;
  snippet: string;
}

export interface NotesSearchResult {
  displayRoot: string;
  query: string;
  dir: string;
  count: number;
  scannedFiles: number;
  truncated: boolean;
  hits: NotesSearchHit[];
}

export interface NotesReadResult {
  displayRoot: string;
  path: string;
  totalLines: number;
  startLine: number;
  endLine: number;
  truncated: boolean;
  bytes: number;
  content: string;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  const int = Math.floor(value);
  if (int < min) return min;
  if (int > max) return max;
  return int;
}

function isMarkdownFileName(name: string): boolean {
  const ext = path.extname(name).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function isHiddenOrSkippedName(name: string, isDir: boolean): boolean {
  if (!name || name.startsWith(".")) return true;
  if (isDir && SKIPPED_DIR_NAMES.has(name.toLowerCase())) return true;
  return false;
}

function isInsideRoot(realTarget: string, realRoot: string): boolean {
  return realTarget === realRoot || realTarget.startsWith(realRoot + path.sep);
}

function normalizeRelativePath(raw: string | undefined, allowEmpty: boolean): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed === ".") {
    if (allowEmpty) return "";
    throw new InvalidParamsError("笔记相对路径不能为空。");
  }
  if (
    trimmed.includes("\0") ||
    trimmed.startsWith("~") ||
    path.isAbsolute(trimmed) ||
    /^[A-Za-z]:[\\/]/.test(trimmed)
  ) {
    throw new InvalidParamsError("仅允许使用笔记库内的相对路径。");
  }
  const normalized = trimmed.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized === ".") {
    if (allowEmpty) return "";
    throw new InvalidParamsError("笔记相对路径不能为空。");
  }
  const segments = normalized.split("/");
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
    throw new InvalidParamsError("路径不合法（禁止包含 .. 或隐藏目录/文件）。");
  }
  return segments.join("/");
}

interface ResolvedRootContext {
  settings: NotesExportSettings;
  realRoot: string;
  displayRoot: string;
}

function requireReadableRoot(options: NotesReaderOptions = {}): ResolvedRootContext {
  const settings = loadNotesExportSettings(options.overrideRoot, options.settingsFile);
  if (!settings.agentReadEnabled) {
    throw new NotesReadForbiddenError();
  }
  let realRoot: string;
  try {
    const stat = fs.statSync(settings.notesRoot);
    if (!stat.isDirectory()) {
      throw new NotesNotFoundError("已配置的笔记库根目录不存在或不是文件夹。");
    }
    realRoot = fs.realpathSync(settings.notesRoot);
  } catch (error) {
    if (error instanceof WeiboApiError) throw error;
    throw new NotesNotFoundError("已配置的笔记库根目录不存在。");
  }
  return {
    settings,
    realRoot,
    displayRoot: formatDisplayPath(settings.notesRoot),
  };
}

function resolveCanonicalPathInsideRoot(
  realRoot: string,
  relativePosixPath: string,
  excludedDirs: readonly string[],
  expectedKind: "dir" | "file"
): { realPath: string; stat: fs.Stats } {
  if (relativePosixPath && isExcludedRelativePath(relativePosixPath, excludedDirs)) {
    throw new NotesReadForbiddenError("该路径位于已排除的隐私目录内，禁止读取。");
  }
  const candidate = relativePosixPath
    ? path.resolve(realRoot, ...relativePosixPath.split("/"))
    : realRoot;
  if (!isInsideRoot(candidate, realRoot)) {
    throw new InvalidParamsError("路径越界，禁止访问笔记库以外的位置。");
  }
  let realTarget: string;
  let stat: fs.Stats;
  try {
    realTarget = fs.realpathSync(candidate);
    stat = fs.statSync(realTarget);
  } catch {
    throw new NotesNotFoundError();
  }
  if (!isInsideRoot(realTarget, realRoot)) {
    throw new InvalidParamsError("检测到指向笔记库外部的软链接，已拒绝访问。");
  }
  const canonicalRel = path.relative(realRoot, realTarget).replace(/\\/g, "/");
  if (canonicalRel && isExcludedRelativePath(canonicalRel, excludedDirs)) {
    throw new NotesReadForbiddenError("目标路径解析后落在已排除目录内，已拒绝访问。");
  }
  if (canonicalRel) {
    const canonicalSegments = canonicalRel.split("/");
    if (canonicalSegments.some((seg) => seg.startsWith("."))) {
      throw new InvalidParamsError("禁止访问隐藏目录或隐藏文件。");
    }
  }
  if (expectedKind === "dir" && !stat.isDirectory()) {
    throw new InvalidParamsError("目标路径不是目录。");
  }
  if (expectedKind === "file" && !stat.isFile()) {
    throw new InvalidParamsError("目标路径不是普通文件。");
  }
  return { realPath: realTarget, stat };
}

function safeResolveChildEntry(
  realRoot: string,
  parentRealDir: string,
  entryName: string,
  relativePosixPath: string,
  excludedDirs: readonly string[]
): { realPath: string; stat: fs.Stats; kind: "dir" | "file" } | null {
  if (entryName.startsWith(".")) return null;
  if (isExcludedRelativePath(relativePosixPath, excludedDirs)) return null;

  const fullPath = path.join(parentRealDir, entryName);
  let realPath: string;
  let stat: fs.Stats;
  try {
    realPath = fs.realpathSync(fullPath);
    stat = fs.statSync(realPath);
  } catch {
    return null;
  }
  if (!isInsideRoot(realPath, realRoot)) return null;

  const canonicalRel = path.relative(realRoot, realPath).replace(/\\/g, "/");
  if (canonicalRel) {
    if (isExcludedRelativePath(canonicalRel, excludedDirs)) return null;
    if (canonicalRel.split("/").some((seg) => seg.startsWith("."))) return null;
  }

  if (stat.isDirectory()) {
    if (isHiddenOrSkippedName(entryName, true)) return null;
    return { realPath, stat, kind: "dir" };
  }
  if (stat.isFile()) {
    if (isHiddenOrSkippedName(entryName, false) || !isMarkdownFileName(entryName)) return null;
    return { realPath, stat, kind: "file" };
  }
  return null;
}

export function getNotesStatus(options: NotesReaderOptions = {}): NotesStatusResult {
  const settings = loadNotesExportSettings(options.overrideRoot, options.settingsFile);
  const displayRoot = formatDisplayPath(settings.notesRoot);

  let realRoot: string;
  try {
    const stat = fs.statSync(settings.notesRoot);
    if (!stat.isDirectory()) {
      return {
        enabled: settings.agentReadEnabled,
        displayRoot,
        exists: false,
        excludedDirs: settings.readExcludedDirs,
        markdownCount: 0,
        truncated: false,
      };
    }
    realRoot = fs.realpathSync(settings.notesRoot);
  } catch {
    return {
      enabled: settings.agentReadEnabled,
      displayRoot,
      exists: false,
      excludedDirs: settings.readExcludedDirs,
      markdownCount: 0,
      truncated: false,
    };
  }

  if (!settings.agentReadEnabled) {
    return {
      enabled: false,
      displayRoot,
      exists: true,
      excludedDirs: settings.readExcludedDirs,
      markdownCount: 0,
      truncated: false,
    };
  }

  let markdownCount = 0;
  let scannedNodes = 0;
  let truncated = false;
  const visitedDirs = new Set<string>([realRoot]);
  const stack: Array<{ realDir: string; relDir: string }> = [{ realDir: realRoot, relDir: "" }];

  while (stack.length > 0) {
    const current = stack.pop()!;
    let names: string[];
    try {
      names = fs.readdirSync(current.realDir);
    } catch {
      continue;
    }
    for (const name of names) {
      if (scannedNodes >= NOTES_MAX_SCAN_NODES) {
        truncated = true;
        break;
      }
      scannedNodes += 1;
      const rel = current.relDir ? `${current.relDir}/${name}` : name;
      const resolved = safeResolveChildEntry(
        realRoot,
        current.realDir,
        name,
        rel,
        settings.readExcludedDirs
      );
      if (!resolved) continue;
      if (resolved.kind === "dir") {
        if (!visitedDirs.has(resolved.realPath)) {
          visitedDirs.add(resolved.realPath);
          stack.push({ realDir: resolved.realPath, relDir: rel });
        }
      } else {
        markdownCount += 1;
      }
    }
    if (truncated) break;
  }

  return {
    enabled: true,
    displayRoot,
    exists: true,
    excludedDirs: settings.readExcludedDirs,
    markdownCount,
    truncated,
  };
}

export function listNotesTree(
  params: { dir?: string; depth?: number; limit?: number } & NotesReaderOptions = {}
): NotesTreeResult {
  const { settings, realRoot, displayRoot } = requireReadableRoot(params);
  const relDir = normalizeRelativePath(params.dir, true);
  const depth = clampInt(params.depth, NOTES_TREE_DEFAULT_DEPTH, 1, NOTES_TREE_MAX_DEPTH);
  const limit = clampInt(params.limit, NOTES_TREE_DEFAULT_LIMIT, 1, NOTES_TREE_MAX_LIMIT);

  const { realPath: startRealDir } = resolveCanonicalPathInsideRoot(
    realRoot,
    relDir,
    settings.readExcludedDirs,
    "dir"
  );

  const entries: NotesTreeEntry[] = [];
  const visitedDirs = new Set<string>([startRealDir]);
  let scannedNodes = 0;
  let truncated = false;

  const walk = (currentRealDir: string, currentRelDir: string, currentDepth: number): void => {
    let names: string[];
    try {
      names = fs.readdirSync(currentRealDir).sort((a, b) => a.localeCompare(b, "zh-CN"));
    } catch {
      return;
    }

    const dirs: Array<{ name: string; rel: string; realPath: string }> = [];
    const files: Array<{ name: string; rel: string; size: number; mtimeMs: number }> = [];

    for (const name of names) {
      if (scannedNodes >= NOTES_MAX_SCAN_NODES) {
        truncated = true;
        return;
      }
      scannedNodes += 1;
      const rel = currentRelDir ? `${currentRelDir}/${name}` : name;
      const resolved = safeResolveChildEntry(
        realRoot,
        currentRealDir,
        name,
        rel,
        settings.readExcludedDirs
      );
      if (!resolved) continue;
      if (resolved.kind === "dir") {
        dirs.push({ name, rel, realPath: resolved.realPath });
      } else {
        files.push({ name, rel, size: resolved.stat.size, mtimeMs: Math.floor(resolved.stat.mtimeMs) });
      }
    }

    for (const dirItem of dirs) {
      if (entries.length >= limit) {
        truncated = true;
        return;
      }
      entries.push({ path: dirItem.rel, name: dirItem.name, kind: "dir" });
      if (currentDepth < depth && !visitedDirs.has(dirItem.realPath)) {
        visitedDirs.add(dirItem.realPath);
        walk(dirItem.realPath, dirItem.rel, currentDepth + 1);
        if (truncated) return;
      }
    }

    for (const fileItem of files) {
      if (entries.length >= limit) {
        truncated = true;
        return;
      }
      entries.push({
        path: fileItem.rel,
        name: fileItem.name,
        kind: "file",
        size: fileItem.size,
        mtimeMs: fileItem.mtimeMs,
      });
    }
  };

  walk(startRealDir, relDir, 1);

  return {
    displayRoot,
    dir: relDir,
    depth,
    count: entries.length,
    truncated,
    entries,
  };
}

function buildSnippet(lineText: string, firstTermLower: string): string {
  const collapsed = lineText.replace(/\s+/g, " ").trim();
  if (collapsed.length <= NOTES_SEARCH_MAX_SNIPPET_LEN) {
    return collapsed;
  }
  const idx = collapsed.toLowerCase().indexOf(firstTermLower);
  if (idx < 0) {
    return collapsed.slice(0, NOTES_SEARCH_MAX_SNIPPET_LEN - 1) + "…";
  }
  const half = Math.floor(NOTES_SEARCH_MAX_SNIPPET_LEN / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(collapsed.length, start + NOTES_SEARCH_MAX_SNIPPET_LEN);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < collapsed.length ? "…" : "";
  return `${prefix}${collapsed.slice(start, end)}${suffix}`;
}

export function searchNotes(
  params: { query: string; dir?: string; limit?: number } & NotesReaderOptions
): NotesSearchResult {
  const { settings, realRoot, displayRoot } = requireReadableRoot(params);
  const query = (params.query ?? "").trim();
  if (!query || query.length > NOTES_SEARCH_MAX_QUERY_LEN) {
    throw new InvalidParamsError(
      `搜索关键词长度需在 1 到 ${NOTES_SEARCH_MAX_QUERY_LEN} 个字符之间。`
    );
  }
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term.length > 0);
  if (terms.length === 0) {
    throw new InvalidParamsError("搜索关键词不能为空。");
  }

  const relDir = normalizeRelativePath(params.dir, true);
  const limit = clampInt(params.limit, NOTES_SEARCH_DEFAULT_LIMIT, 1, NOTES_SEARCH_MAX_LIMIT);
  const { realPath: startRealDir } = resolveCanonicalPathInsideRoot(
    realRoot,
    relDir,
    settings.readExcludedDirs,
    "dir"
  );

  const hits: NotesSearchHit[] = [];
  const visitedDirs = new Set<string>([startRealDir]);
  const stack: Array<{ realDir: string; relDir: string }> = [{ realDir: startRealDir, relDir }];
  let scannedNodes = 0;
  let scannedFiles = 0;
  let scannedBytes = 0;
  let truncated = false;

  while (stack.length > 0 && !truncated) {
    const current = stack.pop()!;
    let names: string[];
    try {
      names = fs.readdirSync(current.realDir).sort((a, b) => a.localeCompare(b, "zh-CN"));
    } catch {
      continue;
    }

    const subDirs: Array<{ realDir: string; relDir: string }> = [];
    for (const name of names) {
      if (scannedNodes >= NOTES_MAX_SCAN_NODES) {
        truncated = true;
        break;
      }
      scannedNodes += 1;
      const rel = current.relDir ? `${current.relDir}/${name}` : name;
      const resolved = safeResolveChildEntry(
        realRoot,
        current.realDir,
        name,
        rel,
        settings.readExcludedDirs
      );
      if (!resolved) continue;

      if (resolved.kind === "dir") {
        if (!visitedDirs.has(resolved.realPath)) {
          visitedDirs.add(resolved.realPath);
          subDirs.push({ realDir: resolved.realPath, relDir: rel });
        }
        continue;
      }

      if (scannedFiles >= NOTES_SEARCH_MAX_FILES || scannedBytes >= NOTES_SEARCH_MAX_TOTAL_BYTES) {
        truncated = true;
        break;
      }
      if (resolved.stat.size > NOTES_SEARCH_MAX_FILE_BYTES) {
        continue;
      }
      scannedFiles += 1;
      scannedBytes += resolved.stat.size;

      const lowerPath = rel.toLowerCase();
      let content: string;
      try {
        content = fs.readFileSync(resolved.realPath, "utf8");
      } catch {
        continue;
      }
      const lowerContent = content.toLowerCase();
      const allTermsPresent = terms.every(
        (term) => lowerPath.includes(term) || lowerContent.includes(term)
      );
      if (!allTermsPresent) continue;

      const lines = content.split(/\r?\n/);
      let matchedLine = 0;
      let matchedText = "";

      // Prefer a single line matching all terms, then fall back to the first matching term.
      for (let i = 0; i < lines.length; i += 1) {
        const lowerLine = lines[i].toLowerCase();
        if (terms.every((term) => lowerLine.includes(term))) {
          matchedLine = i + 1;
          matchedText = lines[i];
          break;
        }
      }
      if (matchedLine === 0) {
        for (let i = 0; i < lines.length; i += 1) {
          const lowerLine = lines[i].toLowerCase();
          if (terms.some((term) => lowerLine.includes(term))) {
            matchedLine = i + 1;
            matchedText = lines[i];
            break;
          }
        }
      }
      if (matchedLine === 0) {
        matchedLine = 1;
        matchedText = lines.find((line) => line.trim().length > 0) ?? rel;
      }

      hits.push({
        path: rel,
        line: matchedLine,
        snippet: buildSnippet(matchedText, terms[0]),
      });

      if (hits.length >= limit) {
        truncated = true;
        break;
      }
    }

    for (let i = subDirs.length - 1; i >= 0; i -= 1) {
      stack.push(subDirs[i]);
    }
  }

  return {
    displayRoot,
    query,
    dir: relDir,
    count: hits.length,
    scannedFiles,
    truncated,
    hits,
  };
}

export function readNote(
  params: { path: string; startLine?: number; maxLines?: number } & NotesReaderOptions
): NotesReadResult {
  const { settings, realRoot, displayRoot } = requireReadableRoot(params);
  const relPath = normalizeRelativePath(params.path, false);
  if (!isMarkdownFileName(relPath)) {
    throw new InvalidParamsError("仅支持读取 Markdown（.md / .markdown）笔记文件。");
  }

  const { realPath, stat } = resolveCanonicalPathInsideRoot(
    realRoot,
    relPath,
    settings.readExcludedDirs,
    "file"
  );
  if (stat.size > NOTES_READ_MAX_FILE_BYTES) {
    throw new InvalidParamsError(
      `目标笔记过大（超过 ${Math.floor(NOTES_READ_MAX_FILE_BYTES / (1024 * 1024))}MB 上限），暂不支持直接读取。`
    );
  }

  const raw = fs.readFileSync(realPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const totalLines = lines.length;
  const startLine = clampInt(params.startLine, 1, 1, Math.max(1, totalLines));
  const maxLines = clampInt(params.maxLines, NOTES_READ_DEFAULT_MAX_LINES, 1, NOTES_READ_MAX_LINES);

  const selected: string[] = [];
  let bytes = 0;
  let endLine = startLine - 1;
  let truncatedByBytes = false;

  const limitEndIndex = Math.min(totalLines, startLine - 1 + maxLines);
  for (let i = startLine - 1; i < limitEndIndex; i += 1) {
    const line = lines[i];
    const lineBytes = Buffer.byteLength(selected.length > 0 ? `\n${line}` : line, "utf8");
    if (bytes + lineBytes > NOTES_READ_MAX_BYTES) {
      if (selected.length === 0) {
        // Always return at least a prefix of the first requested line so callers can make progress.
        const clipped = Buffer.from(line, "utf8").subarray(0, NOTES_READ_MAX_BYTES).toString("utf8");
        selected.push(clipped);
        bytes = Buffer.byteLength(clipped, "utf8");
        endLine = i + 1;
      }
      truncatedByBytes = true;
      break;
    }
    selected.push(line);
    bytes += lineBytes;
    endLine = i + 1;
  }

  const truncated = truncatedByBytes || endLine < totalLines;
  return {
    displayRoot,
    path: relPath,
    totalLines,
    startLine,
    endLine: Math.max(startLine, endLine),
    truncated,
    bytes,
    content: selected.join("\n"),
  };
}
