import type { NextRequest } from "next/server";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError, SessionMissingError, WeiboApiError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import { getBloggerPost } from "@/server/feed/store";
import { fetchPostComments } from "@/server/feed/weibo-feed";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const session = getServerSession();
    if (!session) throw new SessionMissingError();
    const { id } = await context.params;
    const cleanId = id.trim();
    if (!/^[A-Za-z0-9]{4,32}$/.test(cleanId)) {
      throw new InvalidParamsError("无效的微博 ID。");
    }

    const post = getBloggerPost(session.accountId, cleanId);
    if (!post) {
      throw new WeiboApiError("本地记录中未找到该条微博，请先刷新对应博主动态。", 404, "POST_NOT_FOUND");
    }

    const rawCount = Number(request.nextUrl.searchParams.get("count") ?? "20");
    const count = Number.isFinite(rawCount) ? Math.max(1, Math.min(50, Math.floor(rawCount))) : 20;
    const result = await fetchPostComments(post.postId, post.uid, session.cookie, count);
    return jsonResponse({
      ok: true,
      postId: post.postId,
      totalNumber: result.totalNumber,
      comments: result.comments,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
