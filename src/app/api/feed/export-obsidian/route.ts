import type { NextRequest } from "next/server";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import {
  exportDiscussionToObsidianInbox,
  listObsidianTargetDirs,
} from "@/server/feed/obsidian-export";
import { getBloggerPost } from "@/server/feed/store";
import type { ExportDiscussionEntry } from "@/server/feed/types";

export const dynamic = "force-dynamic";

interface ExportRequestBody {
  title?: string;
  postId?: string | null;
  targetDir?: string;
  customMarkdown?: string;
  includeOriginal?: boolean;
  entries?: Array<{ role?: string; text?: string }>;
}

export async function GET() {
  try {
    return jsonResponse({ ok: true, targets: listObsidianTargetDirs() });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * Explicit user-confirmed export into ~/Obsidian/<targetDir>/.
 * Paths are strictly constrained inside ~/Obsidian/ and never overwrite existing notes.
 */
export async function POST(request: NextRequest) {
  try {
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
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
