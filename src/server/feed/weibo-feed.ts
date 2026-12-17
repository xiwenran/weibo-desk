import {
  InvalidParamsError,
  SessionExpiredError,
  UpstreamBusinessError,
  UpstreamNetworkError,
  UpstreamProtocolError,
  UpstreamTimeoutError,
  WeiboApiError,
} from "@/server/weibo/errors";
import type {
  BloggerPost,
  FollowedBlogger,
  PostComment,
  PostImage,
  PostUrlLink,
  RetweetSummary,
} from "./types";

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
  woriginal?: { url?: string };
  largest?: { url?: string };
  large?: { url?: string };
  bmiddle?: { url?: string };
  thumbnail?: { url?: string };
}

interface RawUrlStruct {
  short_url?: string;
  long_url?: string;
  ori_url?: string;
  url_title?: string;
  pic_ids?: string[];
  pic_infos?: Record<string, RawPicInfo>;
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
  url_struct?: RawUrlStruct[];
  reposts_count?: number;
  comments_count?: number;
  attitudes_count?: number;
  user?: RawUser;
  retweeted_status?: RawStatus;
}

const SINAIMG_HOST_PATTERN = /^([a-z0-9-]+\.)?sinaimg\.cn$/i;

export function normalizeWeiboImageUrl(raw: string | undefined | null): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" && SINAIMG_HOST_PATTERN.test(parsed.hostname)) {
      parsed.protocol = "https:";
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractPicItems(
  picInfos: Record<string, RawPicInfo> | undefined | null,
  picIds?: readonly string[] | null
): PostImage[] {
  if (!picInfos || typeof picInfos !== "object") return [];
  const ids = Array.isArray(picIds) && picIds.length > 0 ? picIds : Object.keys(picInfos);
  const items: PostImage[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const info = picInfos[id];
    if (!info || typeof info !== "object") continue;
    const largeUrl = normalizeWeiboImageUrl(
      info.large?.url ??
        info.largest?.url ??
        info.original?.url ??
        info.woriginal?.url ??
        info.bmiddle?.url ??
        info.thumbnail?.url
    );
    if (!largeUrl || seen.has(largeUrl)) continue;
    seen.add(largeUrl);
    const thumbUrl =
      normalizeWeiboImageUrl(info.bmiddle?.url ?? info.thumbnail?.url) ?? largeUrl;
    items.push({ thumbUrl, largeUrl });
  }
  return items;
}

function normalizeShortUrlKey(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

export function extractUrlLinks(urlStruct: readonly RawUrlStruct[] | undefined | null): PostUrlLink[] {
  if (!Array.isArray(urlStruct) || urlStruct.length === 0) return [];
  const links: PostUrlLink[] = [];
  const seen = new Set<string>();
  for (const entry of urlStruct) {
    if (!entry || typeof entry !== "object") continue;
    const shortUrl = typeof entry.short_url === "string" ? entry.short_url.trim() : "";
    if (!/^https?:\/\//i.test(shortUrl)) continue;
    const key = normalizeShortUrlKey(shortUrl);
    if (!key || seen.has(key)) continue;
    seen.add(key);

    const candidateLong =
      (typeof entry.long_url === "string" && /^https?:\/\//i.test(entry.long_url.trim())
        ? entry.long_url.trim()
        : "") ||
      (typeof entry.ori_url === "string" && /^https?:\/\//i.test(entry.ori_url.trim())
        ? entry.ori_url.trim()
        : "") ||
      shortUrl;
    const title = typeof entry.url_title === "string" ? entry.url_title.trim() : "";
    const images = extractPicItems(entry.pic_infos, entry.pic_ids);
    links.push({
      shortUrl,
      longUrl: candidateLong,
      title,
      images,
    });
  }
  return links;
}

export function mergeUrlLinks(...groups: ReadonlyArray<readonly PostUrlLink[] | undefined>): PostUrlLink[] {
  const merged: PostUrlLink[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    if (!group) continue;
    for (const link of group) {
      const key = normalizeShortUrlKey(link.shortUrl);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(link);
    }
  }
  return merged;
}

export function extractPostMediaFromRaw(raw: unknown): {
  picItems: PostImage[];
  urlLinks: PostUrlLink[];
  retweetPicItems: PostImage[];
  retweetUrlLinks: PostUrlLink[];
} {
  if (!raw || typeof raw !== "object") {
    return { picItems: [], urlLinks: [], retweetPicItems: [], retweetUrlLinks: [] };
  }
  const status = raw as RawStatus;
  const picItems = extractPicItems(status.pic_infos, status.pic_ids);
  const mainLinks = extractUrlLinks(status.url_struct);
  const rt = status.retweeted_status;
  const retweetPicItems = rt ? extractPicItems(rt.pic_infos, rt.pic_ids) : [];
  // Weibo often places retweeted post url_struct items on the top-level status as well.
  const retweetUrlLinks = rt ? mergeUrlLinks(extractUrlLinks(rt.url_struct), mainLinks) : [];
  return {
    picItems,
    urlLinks: mainLinks,
    retweetPicItems,
    retweetUrlLinks,
  };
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

function parseRetweet(
  raw: RawStatus | undefined,
  parentLinks?: readonly PostUrlLink[]
): RetweetSummary | null {
  if (!raw) return null;
  const postId = String(raw.idstr ?? raw.id ?? "").trim();
  const mblogid = String(raw.mblogid ?? "").trim();
  const authorUid = String(raw.user?.idstr ?? raw.user?.id ?? "").trim();
  const authorName = String(raw.user?.screen_name ?? "原博主").trim();
  const text = (raw.text_raw ?? stripHtmlFallback(raw.text ?? "")).trim();
  if (!postId && !text) return null;
  const picItems = extractPicItems(raw.pic_infos, raw.pic_ids);
  const urlLinks = mergeUrlLinks(extractUrlLinks(raw.url_struct), parentLinks);
  return {
    postId,
    mblogid,
    authorUid,
    authorName,
    text,
    longText: null,
    isLongText: Boolean(raw.isLongText),
    picUrls: picItems.map((item) => item.largeUrl),
    picItems,
    urlLinks,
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
    const picItems = extractPicItems(item.pic_infos, item.pic_ids);
    const urlLinks = extractUrlLinks(item.url_struct);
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
        picUrls: picItems.map((pic) => pic.largeUrl),
        picItems,
        urlLinks,
        retweet: parseRetweet(item.retweeted_status, urlLinks),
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

interface RawCommentPic {
  url?: string;
  large?: { url?: string };
  bmiddle?: { url?: string };
  thumbnail?: { url?: string };
}

interface RawComment {
  idstr?: string;
  id?: string | number;
  text_raw?: string;
  text?: string;
  created_at?: string;
  like_counts?: number;
  floor_number?: number;
  pic?: RawCommentPic;
  url_struct?: RawUrlStruct[];
  user?: RawUser;
  comments?: RawComment[];
}

function extractCommentPicItems(pic: RawCommentPic | undefined): PostImage[] {
  if (!pic || typeof pic !== "object") return [];
  const largeUrl = normalizeWeiboImageUrl(pic.large?.url ?? pic.url ?? pic.bmiddle?.url ?? pic.thumbnail?.url);
  if (!largeUrl) return [];
  const thumbUrl = normalizeWeiboImageUrl(pic.bmiddle?.url ?? pic.thumbnail?.url ?? pic.url) ?? largeUrl;
  return [{ thumbUrl, largeUrl }];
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
    const picItems = extractCommentPicItems(item.pic);
    const urlLinks = extractUrlLinks(item.url_struct);
    return {
      id: String(item.idstr ?? item.id ?? ""),
      authorUid: String(item.user?.idstr ?? item.user?.id ?? ""),
      authorName: String(item.user?.screen_name ?? "微博用户"),
      authorAvatar: String(item.user?.avatar_hd ?? item.user?.avatar_large ?? item.user?.profile_image_url ?? ""),
      text: (item.text_raw ?? stripHtmlFallback(item.text ?? "")).trim(),
      createdAtText: item.created_at ?? "",
      likesCount: typeof item.like_counts === "number" ? item.like_counts : 0,
      floorNumber: typeof item.floor_number === "number" ? item.floor_number : null,
      ...(picItems.length > 0 ? { picItems } : {}),
      ...(urlLinks.length > 0 ? { urlLinks } : {}),
      subComments: subList.map((sub) => {
        const subPics = extractCommentPicItems(sub.pic);
        const subLinks = extractUrlLinks(sub.url_struct);
        return {
          id: String(sub.idstr ?? sub.id ?? ""),
          authorName: String(sub.user?.screen_name ?? "微博用户"),
          text: (sub.text_raw ?? stripHtmlFallback(sub.text ?? "")).trim(),
          createdAtText: sub.created_at ?? "",
          likesCount: typeof sub.like_counts === "number" ? sub.like_counts : 0,
          ...(subPics.length > 0 ? { picItems: subPics } : {}),
          ...(subLinks.length > 0 ? { urlLinks: subLinks } : {}),
        };
      }),
    };
  });
  return {
    comments,
    totalNumber: typeof payload.total_number === "number" ? payload.total_number : comments.length,
  };
}
