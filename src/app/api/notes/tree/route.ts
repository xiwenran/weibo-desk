import type { NextRequest } from "next/server";
import { requireAgentRequestOrigin } from "@/server/acp/validation";
import { listNotesTree } from "@/server/notes/reader";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";

export const dynamic = "force-dynamic";

function parseOptionalInt(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  try {
    requireAgentRequestOrigin(request);
    const params = request.nextUrl.searchParams;
    const result = listNotesTree({
      dir: params.get("dir") ?? undefined,
      depth: parseOptionalInt(params.get("depth")),
      limit: parseOptionalInt(params.get("limit")),
    });
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return toErrorResponse(error);
  }
}
