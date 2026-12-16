import type { NextRequest } from "next/server";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError, SessionMissingError, WeiboApiError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import { getBloggerPost, updatePostLongText, updatePostRetweetLongText } from "@/server/feed/store";
import { fetchPostLongText } from "@/server/feed/weibo-feed";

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

    let post = getBloggerPost(session.accountId, cleanId);
    if (!post) {
      throw new WeiboApiError("本地记录中未找到该条微博，请先刷新对应博主动态。", 404, "POST_NOT_FOUND");
    }

    const expand = request.nextUrl.searchParams.get("expand") !== "0";
    const target = request.nextUrl.searchParams.get("target") ?? "all";

    if (expand && (target === "all" || target === "main") && post.isLongText && !post.longText && post.mblogid) {
      try {
        const longText = await fetchPostLongText(post.mblogid, session.cookie, post.uid);
        if (longText) {
          updatePostLongText(session.accountId, post.postId, longText);
          post = { ...post, longText };
        }
      } catch {
        // Degrade gracefully: return stored textRaw when longtext fetch fails.
      }
    }

    if (
      expand &&
      (target === "all" || target === "retweet") &&
      post.retweet &&
      !post.retweet.longText &&
      post.retweet.mblogid &&
      (post.retweet.isLongText || post.retweet.text.length >= 90)
    ) {
      try {
        const rtLongText = await fetchPostLongText(post.retweet.mblogid, session.cookie, post.retweet.authorUid || post.uid);
        if (rtLongText) {
          const updatedRetweet = updatePostRetweetLongText(session.accountId, post.postId, rtLongText);
          if (updatedRetweet) {
            post = { ...post, retweet: updatedRetweet };
          }
        }
      } catch {
        // Degrade gracefully when retweet longtext fails.
      }
    }

    return jsonResponse({ ok: true, post });
  } catch (error) {
    return toErrorResponse(error);
  }
}
