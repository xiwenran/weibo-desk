import type { NextRequest } from "next/server";
import { requireAgentRequestOrigin } from "@/server/acp/validation";
import { searchNotes } from "@/server/notes/reader";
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
    const result = searchNotes({
      query: params.get("q") ?? "",
      dir: params.get("dir") ?? undefined,
      limit: parseOptionalInt(params.get("limit")),
    });
    return jsonResponse({ ok: true, ...result });
  } catch (error) {
    return toErrorResponse(error);
  }
}
