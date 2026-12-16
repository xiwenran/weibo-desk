import {
  InvalidParamsError,
  SessionExpiredError,
  UpstreamBusinessError,
  UpstreamNetworkError,
  UpstreamProtocolError,
  UpstreamTimeoutError,
  WeiboApiError,
} from "@/server/weibo/errors";
import type { BloggerPost, FollowedBlogger, PostComment, RetweetSummary } from "./types";

const WEIBO_USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
const REQUEST_TIMEOUT_MS = 12_000;

export class FeedRateLimitedError extends WeiboApiError {
  constructor(message = "微博接口返回 403 限流或风控，已暂停拉取，请稍后再试。") {
    super(message, 429, "FEED_RATE_LIMITED");
    this.name = "FeedRateLimitedError";
  }
}

/**
 * Extracts a numeric Weibo UID from either a plain UID ("1401527553") or a profile URL
 * ("https://www.weibo.com/u/1401527553", "https://m.weibo.cn/u/1401527553", etc.).
 */
export function parseBloggerUid(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (/^\d{5,20}$/.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith("weibo.com") && !host.endsWith("weibo.cn")) {
      throw new InvalidParamsError("仅支持输入微博 UID 或 weibo.com / weibo.cn 主页链接。");
    }
    const match = /\/u\/(\d{5,20})(?:[/?#]|$)/.exec(parsed.pathname) ??
      /^\/(\d{5,20})(?:[/?#]|$)/.exec(parsed.pathname);
    if (match) {
      return match[1];
    }
  } catch (error) {
    if (error instanceof InvalidParamsError) throw error;
  }
  throw new InvalidParamsError("无法识别博主 UID，请输入数字 UID 或类似 https://www.weibo.com/u/1401527553 的主页链接。");
}

function buildHeaders(cookie: string, uid?: string): HeadersInit {
  return {
    cookie,
    referer: uid ? `https://weibo.com/u/${uid}` : "https://weibo.com/",
    "user-agent": WEIBO_USER_AGENT,
    "x-requested-with": "XMLHttpRequest",
    accept: "application/json, text/plain, */*",
  };
}

async function fetchWeiboAjax<T>(url: string, cookie: string, uid?: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: buildHeaders(cookie, uid),
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new UpstreamTimeoutError("请求微博超时，请稍后重试。");
    }
    throw new UpstreamNetworkError("无法连接微博接口，请检查网络。");
  }

  if (response.status === 401 || (response.status >= 300 && response.status < 400)) {
    throw new SessionExpiredError("微博登录态已过期，请重新登录。");
  }
  if (response.status === 403 || response.status === 429) {
    throw new FeedRateLimitedError();
  }
  if (!response.ok) {
    throw new UpstreamBusinessError(`微博接口返回 HTTP ${response.status}`, "UPSTREAM_HTTP_ERROR");
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new UpstreamProtocolError("微博接口返回了非 JSON 响应，可能登录态已失效。");
  }

  if (typeof body !== "object" || body === null) {
    throw new UpstreamProtocolError("微博接口响应格式异常。");
  }
  const envelope = body as { ok?: number; errno?: string | number; msg?: string };
  if (envelope.ok === 0) {
    throw new UpstreamBusinessError(envelope.msg || "微博接口拒绝了该请求");
  }
  return body as T;
}

interface RawUser {
  idstr?: string;
  id?: string | number;
  screen_name?: string;
  avatar_hd?: string;
  avatar_large?: string;
  profile_image_url?: string;
  description?: string;
  followers_count?: number;
}

interface RawPicInfo {
  original?: { url?: string };
  largest?: { url?: string };
  large?: { url?: string };
  bmiddle?: { url?: string };
}

interface RawStatus {
  idstr?: string;
  id?: string | number;
  mblogid?: string;
  created_at?: string;
  text_raw?: string;
  text?: string;
  isLongText?: boolean;
  pic_ids?: string[];
  pic_infos?: Record<string, RawPicInfo>;
  reposts_count?: number;
  comments_count?: number;
  attitudes_count?: number;
  user?: RawUser;
  retweeted_status?: RawStatus;
}

function extractPicUrls(status: RawStatus): string[] {
  const infos = status.pic_infos;
  if (!infos || typeof infos !== "object") return [];
  const ids = Array.isArray(status.pic_ids) && status.pic_ids.length > 0
    ? status.pic_ids
    : Object.keys(infos);
  const urls: string[] = [];
  for (const id of ids) {
    const info = infos[id];
    const url = info?.large?.url ?? info?.largest?.url ?? info?.original?.url ?? info?.bmiddle?.url;
    if (typeof url === "string" && /^https?:\/\//.test(url)) {
      urls.push(url);
    }
  }
  return urls;
}

function stripHtmlFallback(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function parseCreatedAtTs(raw: string | undefined): number {
  if (!raw) return Math.floor(Date.now() / 1000);
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000);
}

function buildPostUrl(uid: string, mblogid: string, postId: string): string {
  const slug = mblogid || postId;
  return uid ? `https://weibo.com/${uid}/${slug}` : `https://weibo.com/detail/${postId}`;
}

function parseRetweet(raw: RawStatus | undefined): RetweetSummary | null {
  if (!raw) return null;
  const postId = String(raw.idstr ?? raw.id ?? "").trim();
  const mblogid = String(raw.mblogid ?? "").trim();
  const authorUid = String(raw.user?.idstr ?? raw.user?.id ?? "").trim();
  const authorName = String(raw.user?.screen_name ?? "原博主").trim();
  const text = (raw.text_raw ?? stripHtmlFallback(raw.text ?? "")).trim();
  if (!postId && !text) return null;
  return {
    postId,
    mblogid,
    authorUid,
    authorName,
    text,
    longText: null,
    isLongText: Boolean(raw.isLongText),
    picUrls: extractPicUrls(raw),
    sourceUrl: buildPostUrl(authorUid, mblogid, postId),
  };
}

export async function fetchBloggerProfile(uid: string, cookie: string): Promise<Omit<FollowedBlogger, "addedAt" | "lastFetchedAt">> {
  const safeUid = parseBloggerUid(uid);
  const payload = await fetchWeiboAjax<{ data?: { user?: RawUser } }>(
    `https://weibo.com/ajax/profile/info?uid=${encodeURIComponent(safeUid)}`,
    cookie,
    safeUid
  );
  const user = payload.data?.user;
  if (!user || !user.screen_name) {
    throw new UpstreamProtocolError("未找到该博主资料，请确认 UID 是否正确。");
  }
  return {
    uid: String(user.idstr ?? user.id ?? safeUid),
    screenName: user.screen_name,
    avatarUrl: user.avatar_hd ?? user.avatar_large ?? user.profile_image_url ?? "",
    description: user.description ?? "",
    followersCount: typeof user.followers_count === "number" ? user.followers_count : 0,
  };
}

export interface RawPostRecord {
  post: BloggerPost;
  rawJson: string;
}

export async function fetchBloggerPosts(
  uid: string,
  cookie: string,
  options: { page?: number; sinceId?: string } = {}
): Promise<{ posts: RawPostRecord[]; sinceId: string | null }> {
  const safeUid = parseBloggerUid(uid);
  const params = new URLSearchParams({
    uid: safeUid,
    page: String(options.page ?? 1),
    feature: "0",
  });
  if (options.sinceId) {
    params.set("since_id", options.sinceId);
  }
  const payload = await fetchWeiboAjax<{ data?: { list?: RawStatus[]; since_id?: string } }>(
    `https://weibo.com/ajax/statuses/mymblog?${params.toString()}`,
    cookie,
    safeUid
  );
  const list = Array.isArray(payload.data?.list) ? payload.data.list : [];
  const fetchedAt = Math.floor(Date.now() / 1000);
  const posts: RawPostRecord[] = [];
  for (const item of list) {
    const postId = String(item.idstr ?? item.id ?? "").trim();
    if (!postId) continue;
    const mblogid = String(item.mblogid ?? "").trim();
    const authorUid = String(item.user?.idstr ?? item.user?.id ?? safeUid);
    const authorName = String(item.user?.screen_name ?? safeUid);
    const authorAvatar = String(item.user?.avatar_hd ?? item.user?.avatar_large ?? item.user?.profile_image_url ?? "");
    const textRaw = (item.text_raw ?? stripHtmlFallback(item.text ?? "")).trim();
    posts.push({
      post: {
        uid: safeUid,
        authorName,
        authorAvatar,
        postId,
        mblogid,
        createdAtTs: parseCreatedAtTs(item.created_at),
        createdAtText: item.created_at ?? "",
        textRaw,
        longText: null,
        isLongText: Boolean(item.isLongText),
        picUrls: extractPicUrls(item),
        retweet: parseRetweet(item.retweeted_status),
        sourceUrl: buildPostUrl(authorUid, mblogid, postId),
        repostsCount: typeof item.reposts_count === "number" ? item.reposts_count : 0,
        commentsCount: typeof item.comments_count === "number" ? item.comments_count : 0,
        attitudesCount: typeof item.attitudes_count === "number" ? item.attitudes_count : 0,
        fetchedAt,
      },
      rawJson: JSON.stringify(item),
    });
  }
  return {
    posts,
    sinceId: typeof payload.data?.since_id === "string" ? payload.data.since_id : null,
  };
}

export async function fetchPostLongText(mblogid: string, cookie: string, uid?: string): Promise<string | null> {
  const cleanId = mblogid.trim();
  if (!cleanId) return null;
  const payload = await fetchWeiboAjax<{ data?: { longTextContent?: string } }>(
    `https://weibo.com/ajax/statuses/longtext?id=${encodeURIComponent(cleanId)}`,
    cookie,
    uid
  );
  const text = payload.data?.longTextContent;
  return typeof text === "string" && text.trim().length > 0 ? text.trim() : null;
}

interface RawComment {
  idstr?: string;
  id?: string | number;
  text_raw?: string;
  text?: string;
  created_at?: string;
  like_counts?: number;
  floor_number?: number;
  user?: RawUser;
  comments?: RawComment[];
}

export async function fetchPostComments(
  postId: string,
  uid: string,
  cookie: string,
  count = 20
): Promise<{ comments: PostComment[]; totalNumber: number }> {
  const safeCount = Math.max(1, Math.min(50, Math.floor(count)));
  const params = new URLSearchParams({
    flow: "0",
    is_reload: "1",
    id: postId.trim(),
    is_show_bulletin: "2",
    is_mix: "0",
    count: String(safeCount),
    uid: uid.trim(),
  });
  const payload = await fetchWeiboAjax<{ data?: RawComment[]; total_number?: number }>(
    `https://weibo.com/ajax/statuses/buildComments?${params.toString()}`,
    cookie,
    uid
  );
  const rawList = Array.isArray(payload.data) ? payload.data : [];
  const comments: PostComment[] = rawList.map((item) => {
    const subList = Array.isArray(item.comments) ? item.comments : [];
    return {
      id: String(item.idstr ?? item.id ?? ""),
      authorUid: String(item.user?.idstr ?? item.user?.id ?? ""),
      authorName: String(item.user?.screen_name ?? "微博用户"),
      authorAvatar: String(item.user?.avatar_hd ?? item.user?.avatar_large ?? item.user?.profile_image_url ?? ""),
      text: (item.text_raw ?? stripHtmlFallback(item.text ?? "")).trim(),
      createdAtText: item.created_at ?? "",
      likesCount: typeof item.like_counts === "number" ? item.like_counts : 0,
      floorNumber: typeof item.floor_number === "number" ? item.floor_number : null,
      subComments: subList.map((sub) => ({
        id: String(sub.idstr ?? sub.id ?? ""),
        authorName: String(sub.user?.screen_name ?? "微博用户"),
        text: (sub.text_raw ?? stripHtmlFallback(sub.text ?? "")).trim(),
        createdAtText: sub.created_at ?? "",
        likesCount: typeof sub.like_counts === "number" ? sub.like_counts : 0,
      })),
    };
  });
  return {
    comments,
    totalNumber: typeof payload.total_number === "number" ? payload.total_number : comments.length,
  };
}
