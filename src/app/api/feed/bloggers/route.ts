import type { NextRequest } from "next/server";
import { getServerSession } from "@/server/weibo/session";
import { InvalidParamsError, SessionMissingError } from "@/server/weibo/errors";
import { jsonResponse, toErrorResponse } from "@/server/weibo/http";
import {
  listFollowedBloggers,
  removeFollowedBlogger,
  upsertBloggerPosts,
  upsertFollowedBlogger,
} from "@/server/feed/store";
import { fetchBloggerPosts, fetchBloggerProfile, parseBloggerUid } from "@/server/feed/weibo-feed";

export const dynamic = "force-dynamic";

function requireSession() {
  const session = getServerSession();
  if (!session) throw new SessionMissingError();
  return session;
}

export async function GET() {
  try {
    const session = requireSession();
    const bloggers = listFollowedBloggers(session.accountId);
    return jsonResponse({ ok: true, accountId: session.accountId, bloggers });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = requireSession();
    const body = (await request.json().catch(() => null)) as { input?: string; uid?: string } | null;
    const raw = typeof body?.input === "string" ? body.input : typeof body?.uid === "string" ? body.uid : "";
    if (!raw.trim()) {
      throw new InvalidParamsError("请输入博主 UID 或微博主页链接。");
    }
    const uid = parseBloggerUid(raw);
    const profile = await fetchBloggerProfile(uid, session.cookie);
    const { posts } = await fetchBloggerPosts(profile.uid, session.cookie, { page: 1 });
    const now = Math.floor(Date.now() / 1000);
    const blogger = upsertFollowedBlogger(session.accountId, profile, { markFetchedAt: now });
    const savedCount = upsertBloggerPosts(session.accountId, posts);
    return jsonResponse({ ok: true, blogger, savedCount });
  } catch (error) {
    return toErrorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const session = requireSession();
    const uid = request.nextUrl.searchParams.get("uid")?.trim() ?? "";
    if (!/^\d{5,20}$/.test(uid)) {
      throw new InvalidParamsError("缺少有效的博主 UID。");
    }
    removeFollowedBlogger(session.accountId, uid);
    return jsonResponse({ ok: true, uid });
  } catch (error) {
    return toErrorResponse(error);
  }
}
