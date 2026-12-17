import type { NextRequest } from "next/server";
import { requireAgentRequestOrigin } from "@/server/acp/validation";
import { getNotesStatus } from "@/server/notes/reader";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    requireAgentRequestOrigin(request);
    const status = getNotesStatus();
    return jsonResponse({ ok: true, ...status });
  } catch (error) {
    return toErrorResponse(error);
  }
}
