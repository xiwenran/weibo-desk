import type { NextRequest } from "next/server";
import { requireAgentRequestOrigin } from "@/server/acp/validation";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import {
  exportDiscussionToObsidianInbox,
  formatDisplayPath,
  listObsidianTargetDirs,
  loadNotesExportSettings,
  saveNotesExportSettings,
} from "@/server/feed/obsidian-export";
import { getBloggerPost } from "@/server/feed/store";
import type { ExportDiscussionEntry } from "@/server/feed/types";

export const dynamic = "force-dynamic";

interface ExportRequestBody {
  title?: string;
  postId?: string | null;
  notesRoot?: string;
  targetDir?: string;
  customMarkdown?: string;
  includeOriginal?: boolean;
  entries?: Array<{ role?: string; text?: string }>;
}

interface SettingsPatchBody {
  notesRoot?: string;
  lastTargetDir?: string;
  agentReadEnabled?: boolean;
  readExcludedDirs?: string[];
}

export async function GET(request: NextRequest) {
  try {
    const queryRoot = request.nextUrl.searchParams.get("root") ?? undefined;
    const settings = loadNotesExportSettings(queryRoot);
    return jsonResponse({
      ok: true,
      notesRoot: settings.notesRoot,
      displayRoot: formatDisplayPath(settings.notesRoot),
      lastTargetDir: settings.lastTargetDir,
      agentReadEnabled: settings.agentReadEnabled,
      readExcludedDirs: settings.readExcludedDirs,
      targets: listObsidianTargetDirs(settings.notesRoot),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function PATCH(request: NextRequest) {
  try {
    requireAgentRequestOrigin(request);
    const body = (await request.json().catch(() => null)) as SettingsPatchBody | null;
    if (!body || typeof body !== "object") {
      throw new InvalidParamsError("无效的配置请求体。");
    }
    const saved = saveNotesExportSettings({
      notesRoot: typeof body.notesRoot === "string" ? body.notesRoot : undefined,
      lastTargetDir: typeof body.lastTargetDir === "string" ? body.lastTargetDir : undefined,
      agentReadEnabled: typeof body.agentReadEnabled === "boolean" ? body.agentReadEnabled : undefined,
      readExcludedDirs: Array.isArray(body.readExcludedDirs) ? body.readExcludedDirs : undefined,
    });
    return jsonResponse({
      ok: true,
      notesRoot: saved.notesRoot,
      displayRoot: formatDisplayPath(saved.notesRoot),
      lastTargetDir: saved.lastTargetDir,
      agentReadEnabled: saved.agentReadEnabled,
      readExcludedDirs: saved.readExcludedDirs,
      targets: listObsidianTargetDirs(saved.notesRoot),
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * Explicit user-confirmed export into <notesRoot>/<targetDir>/.
 * Paths are strictly constrained inside the configured notes root and never overwrite existing files.
 */
export async function POST(request: NextRequest) {
  try {
    requireAgentRequestOrigin(request);
    const body = (await request.json().catch(() => null)) as ExportRequestBody | null;
    if (!body || typeof body !== "object") {
      throw new InvalidParamsError("无效的导出请求体。");
    }
    const entries: ExportDiscussionEntry[] = Array.isArray(body.entries)
      ? body.entries
          .filter(
            (item): item is { role: "user" | "agent"; text: string } =>
              (item?.role === "user" || item?.role === "agent") &&
              typeof item.text === "string" &&
              item.text.trim().length > 0
          )
          .slice(0, 200)
      : [];

    const session = getServerSession();
    const post =
      session && typeof body.postId === "string" && body.postId.trim().length > 0
        ? getBloggerPost(session.accountId, body.postId.trim())
        : null;

    const result = exportDiscussionToObsidianInbox({
      title: typeof body.title === "string" ? body.title : "",
      obsidianRoot: typeof body.notesRoot === "string" && body.notesRoot.trim() ? body.notesRoot : undefined,
      targetDir: typeof body.targetDir === "string" ? body.targetDir : undefined,
      customMarkdown: typeof body.customMarkdown === "string" ? body.customMarkdown : undefined,
      includeOriginal: body.includeOriginal !== false,
      entries,
      post,
    });
    return jsonResponse({
      ok: true,
      fileName: result.fileName,
      filePath: result.filePath,
      relativePath: result.relativePath,
      notesRoot: result.notesRoot,
      displayRoot: result.displayRoot,
      displayPath: result.displayPath,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
