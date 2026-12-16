import type { NextRequest } from "next/server";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError, SessionMissingError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import {
  listBloggerPosts,
  listFollowedBloggers,
  markBloggerFetched,
  upsertBloggerPosts,
} from "@/server/feed/store";
import { FeedRateLimitedError, fetchBloggerPosts, parseBloggerUid } from "@/server/feed/weibo-feed";

export const dynamic = "force-dynamic";

function requireSession() {
  const session = getServerSession();
  if (!session) throw new SessionMissingError();
  return session;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function GET(request: NextRequest) {
  try {
    const session = requireSession();
    const query = request.nextUrl.searchParams;
    const rawUid = query.get("uid")?.trim() ?? "";
    const uid = rawUid ? parseBloggerUid(rawUid) : undefined;
    const search = query.get("search")?.trim() ?? "";
    const rawLimit = Number(query.get("limit") ?? "100");
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : 100;

    const posts = listBloggerPosts(session.accountId, { uid, search, limit });
    return jsonResponse({ ok: true, accountId: session.accountId, count: posts.length, posts });
  } catch (error) {
    return toErrorResponse(error);
  }
}

/**
 * Manual, low-frequency refresh or older-page fetch for one blogger or the followed list.
 * Never polls in the background; pauses immediately on 403 rate limit.
 */
export async function POST(request: NextRequest) {
  try {
    const session = requireSession();
    const body = (await request.json().catch(() => ({}))) as {
      uid?: string;
      page?: number;
      sinceId?: string;
      limit?: number;
    };
    const page = typeof body.page === "number" && body.page >= 1 && body.page <= 50 ? Math.floor(body.page) : 1;
    const sinceId = typeof body.sinceId === "string" && body.sinceId.trim().length > 0 ? body.sinceId.trim() : undefined;
    const limit = typeof body.limit === "number" && body.limit >= 1 ? Math.min(500, Math.floor(body.limit)) : 120;

    const targets = body.uid
      ? [parseBloggerUid(body.uid)]
      : listFollowedBloggers(session.accountId).map((b) => b.uid);

    if (targets.length === 0) {
      throw new InvalidParamsError("请先添加至少一位关注的博主。");
    }

    let totalSaved = 0;
    let nextSinceId: string | null = null;
    let fetchedBatchCount = 0;
    const refreshed: string[] = [];
    for (let i = 0; i < targets.length; i += 1) {
      const uid = targets[i];
      if (i > 0) {
        // Gentle natural spacing between bloggers to avoid triggering Weibo rate limits.
        await sleep(900 + Math.floor(Math.random() * 400));
      }
      try {
        const result = await fetchBloggerPosts(uid, session.cookie, {
          page,
          sinceId: targets.length === 1 ? sinceId : undefined,
        });
        fetchedBatchCount += result.posts.length;
        nextSinceId = result.sinceId;
        totalSaved += upsertBloggerPosts(session.accountId, result.posts);
        markBloggerFetched(session.accountId, uid);
        refreshed.push(uid);
      } catch (error) {
        if (error instanceof FeedRateLimitedError) {
          throw error;
        }
        if (targets.length === 1) throw error;
      }
    }

    const posts = listBloggerPosts(session.accountId, {
      uid: body.uid ? targets[0] : undefined,
      limit,
    });
    return jsonResponse({
      ok: true,
      refreshed,
      totalSaved,
      fetchedBatchCount,
      nextSinceId,
      hasMore: fetchedBatchCount > 0 && Boolean(nextSinceId || targets.length > 1),
      posts,
    });
  } catch (error) {
    return toErrorResponse(error);
  }
}
