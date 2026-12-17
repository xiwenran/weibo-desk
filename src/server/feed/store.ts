import { getDatabase, runInTransaction } from "@/server/store/db";
import type { BloggerPost, FollowedBlogger, PostImage, RetweetSummary } from "./types";
import {
  extractPostMediaFromRaw,
  mergeUrlLinks,
  normalizeWeiboImageUrl,
  type RawPostRecord,
} from "./weibo-feed";

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function listFollowedBloggers(accountId: string): FollowedBlogger[] {
  const db = getDatabase();
  const rows = db
    .prepare(
      `select uid, screen_name, avatar_url, description, followers_count, added_at, last_fetched_at
       from followed_bloggers
       where account_id = ?
       order by added_at desc`
    )
    .all(accountId) as Array<{
    uid: string;
    screen_name: string;
    avatar_url: string;
    description: string;
    followers_count: number | bigint;
    added_at: number | bigint;
    last_fetched_at: number | bigint | null;
  }>;

  return rows.map((row) => ({
    uid: row.uid,
    screenName: row.screen_name,
    avatarUrl: row.avatar_url,
    description: row.description,
    followersCount: Number(row.followers_count),
    addedAt: Number(row.added_at),
    lastFetchedAt: row.last_fetched_at === null ? null : Number(row.last_fetched_at),
  }));
}

export function getFollowedBlogger(accountId: string, uid: string): FollowedBlogger | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `select uid, screen_name, avatar_url, description, followers_count, added_at, last_fetched_at
       from followed_bloggers
       where account_id = ? and uid = ?`
    )
    .get(accountId, uid) as
    | {
        uid: string;
        screen_name: string;
        avatar_url: string;
        description: string;
        followers_count: number | bigint;
        added_at: number | bigint;
        last_fetched_at: number | bigint | null;
      }
    | undefined;
  if (!row) return null;
  return {
    uid: row.uid,
    screenName: row.screen_name,
    avatarUrl: row.avatar_url,
    description: row.description,
    followersCount: Number(row.followers_count),
    addedAt: Number(row.added_at),
    lastFetchedAt: row.last_fetched_at === null ? null : Number(row.last_fetched_at),
  };
}

export function upsertFollowedBlogger(
  accountId: string,
  blogger: Omit<FollowedBlogger, "addedAt" | "lastFetchedAt">,
  options: { markFetchedAt?: number } = {}
): FollowedBlogger {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);
  const existing = getFollowedBlogger(accountId, blogger.uid);
  const addedAt = existing?.addedAt ?? now;
  const lastFetchedAt = options.markFetchedAt ?? existing?.lastFetchedAt ?? null;
  db.prepare(
    `insert into followed_bloggers
      (account_id, uid, screen_name, avatar_url, description, followers_count, added_at, last_fetched_at)
     values (?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(account_id, uid) do update set
       screen_name = excluded.screen_name,
       avatar_url = excluded.avatar_url,
       description = excluded.description,
       followers_count = excluded.followers_count,
       last_fetched_at = coalesce(excluded.last_fetched_at, followed_bloggers.last_fetched_at)`
  ).run(
    accountId,
    blogger.uid,
    blogger.screenName,
    blogger.avatarUrl,
    blogger.description,
    blogger.followersCount,
    addedAt,
    lastFetchedAt
  );
  return {
    ...blogger,
    addedAt,
    lastFetchedAt,
  };
}

export function markBloggerFetched(accountId: string, uid: string, fetchedAt = Math.floor(Date.now() / 1000)): void {
  const db = getDatabase();
  db.prepare("update followed_bloggers set last_fetched_at = ? where account_id = ? and uid = ?").run(
    fetchedAt,
    accountId,
    uid
  );
}

export function removeFollowedBlogger(accountId: string, uid: string): void {
  const db = getDatabase();
  db.prepare("delete from followed_bloggers where account_id = ? and uid = ?").run(accountId, uid);
}

export function upsertBloggerPosts(accountId: string, records: readonly RawPostRecord[]): number {
  if (records.length === 0) return 0;
  const db = getDatabase();
  const stmt = db.prepare(
    `insert into blogger_posts (
       account_id, uid, post_id, mblogid, created_at_ts, created_at_text,
       text_raw, long_text, is_long_text, pic_urls_json, retweet_json, source_url,
       reposts_count, comments_count, attitudes_count, raw_json, fetched_at
     ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     on conflict(account_id, post_id) do update set
       text_raw = excluded.text_raw,
       long_text = coalesce(blogger_posts.long_text, excluded.long_text),
       is_long_text = excluded.is_long_text,
       pic_urls_json = excluded.pic_urls_json,
       retweet_json = excluded.retweet_json,
       reposts_count = excluded.reposts_count,
       comments_count = excluded.comments_count,
       attitudes_count = excluded.attitudes_count,
       raw_json = excluded.raw_json,
       fetched_at = excluded.fetched_at`
  );
  runInTransaction(() => {
    for (const { post, rawJson } of records) {
      stmt.run(
        accountId,
        post.uid,
        post.postId,
        post.mblogid,
        post.createdAtTs,
        post.createdAtText,
        post.textRaw,
        post.longText,
        post.isLongText ? 1 : 0,
        JSON.stringify(post.picUrls),
        post.retweet ? JSON.stringify(post.retweet) : null,
        post.sourceUrl,
        post.repostsCount,
        post.commentsCount,
        post.attitudesCount,
        rawJson,
        post.fetchedAt
      );
    }
  });
  return records.length;
}

export function updatePostLongText(accountId: string, postId: string, longText: string): void {
  const db = getDatabase();
  db.prepare("update blogger_posts set long_text = ? where account_id = ? and post_id = ?").run(
    longText,
    accountId,
    postId
  );
}

export function updatePostRetweetLongText(accountId: string, postId: string, longText: string): RetweetSummary | null {
  const post = getBloggerPost(accountId, postId);
  if (!post?.retweet) return null;
  const updated: RetweetSummary = { ...post.retweet, longText };
  const db = getDatabase();
  db.prepare("update blogger_posts set retweet_json = ? where account_id = ? and post_id = ?").run(
    JSON.stringify(updated),
    accountId,
    postId
  );
  return updated;
}

interface StoredPostRow {
  uid: string;
  screen_name: string | null;
  avatar_url: string | null;
  post_id: string;
  mblogid: string;
  created_at_ts: number | bigint;
  created_at_text: string;
  text_raw: string;
  long_text: string | null;
  is_long_text: number | bigint;
  pic_urls_json: string;
  retweet_json: string | null;
  source_url: string;
  reposts_count: number | bigint;
  comments_count: number | bigint;
  attitudes_count: number | bigint;
  raw_json: string | null;
  fetched_at: number | bigint;
}

function fallbackPicItems(picUrls: readonly string[]): PostImage[] {
  const items: PostImage[] = [];
  for (const raw of picUrls) {
    const normalized = normalizeWeiboImageUrl(raw);
    if (normalized) {
      items.push({ thumbUrl: normalized, largeUrl: normalized });
    }
  }
  return items;
}

function mapStoredPost(row: StoredPostRow): BloggerPost {
  const rawObj = safeJsonParse<unknown>(row.raw_json, null);
  const rawMedia = extractPostMediaFromRaw(rawObj);
  const storedPicUrls = safeJsonParse<string[]>(row.pic_urls_json, []);
  const picItems = rawMedia.picItems.length > 0 ? rawMedia.picItems : fallbackPicItems(storedPicUrls);
  const storedRetweet = safeJsonParse<RetweetSummary | null>(row.retweet_json, null);
  const retweet: RetweetSummary | null = storedRetweet
    ? {
        ...storedRetweet,
        picItems:
          storedRetweet.picItems && storedRetweet.picItems.length > 0
            ? storedRetweet.picItems
            : rawMedia.retweetPicItems.length > 0
              ? rawMedia.retweetPicItems
              : fallbackPicItems(storedRetweet.picUrls ?? []),
        urlLinks: mergeUrlLinks(storedRetweet.urlLinks, rawMedia.retweetUrlLinks),
      }
    : null;

  return {
    uid: row.uid,
    authorName: row.screen_name || row.uid,
    authorAvatar: row.avatar_url || "",
    postId: row.post_id,
    mblogid: row.mblogid,
    createdAtTs: Number(row.created_at_ts),
    createdAtText: row.created_at_text,
    textRaw: row.text_raw,
    longText: row.long_text,
    isLongText: Number(row.is_long_text) === 1,
    picUrls: picItems.map((item) => item.largeUrl),
    picItems,
    urlLinks: rawMedia.urlLinks,
    retweet,
    sourceUrl: row.source_url,
    repostsCount: Number(row.reposts_count),
    commentsCount: Number(row.comments_count),
    attitudesCount: Number(row.attitudes_count),
    fetchedAt: Number(row.fetched_at),
  };
}

export function listBloggerPosts(
  accountId: string,
  options: { uid?: string; search?: string; limit?: number } = {}
): BloggerPost[] {
  const db = getDatabase();
  const conditions = ["p.account_id = ?"];
  const params: Array<string | number> = [accountId];
  if (options.uid) {
    conditions.push("p.uid = ?");
    params.push(options.uid);
  }
  if (options.search && options.search.trim().length > 0) {
    const pattern = `%${options.search.trim()}%`;
    conditions.push("(p.text_raw like ? or coalesce(p.long_text, '') like ? or coalesce(p.retweet_json, '') like ?)");
    params.push(pattern, pattern, pattern);
  }
  const limit = Math.max(1, Math.min(500, options.limit ?? 100));
  params.push(limit);

  const rows = db
    .prepare(
      `select p.uid, b.screen_name, b.avatar_url, p.post_id, p.mblogid,
              p.created_at_ts, p.created_at_text, p.text_raw, p.long_text, p.is_long_text,
              p.pic_urls_json, p.retweet_json, p.source_url,
              p.reposts_count, p.comments_count, p.attitudes_count, p.raw_json, p.fetched_at
       from blogger_posts p
       left join followed_bloggers b on b.account_id = p.account_id and b.uid = p.uid
       where ${conditions.join(" and ")}
       order by p.created_at_ts desc
       limit ?`
    )
    .all(...params) as unknown as StoredPostRow[];

  return rows.map(mapStoredPost);
}

export function getBloggerPost(accountId: string, postId: string): BloggerPost | null {
  const db = getDatabase();
  const row = db
    .prepare(
      `select p.uid, b.screen_name, b.avatar_url, p.post_id, p.mblogid,
              p.created_at_ts, p.created_at_text, p.text_raw, p.long_text, p.is_long_text,
              p.pic_urls_json, p.retweet_json, p.source_url,
              p.reposts_count, p.comments_count, p.attitudes_count, p.raw_json, p.fetched_at
       from blogger_posts p
       left join followed_bloggers b on b.account_id = p.account_id and b.uid = p.uid
       where p.account_id = ? and (p.post_id = ? or p.mblogid = ?)`
    )
    .get(accountId, postId, postId) as StoredPostRow | undefined;

  return row ? mapStoredPost(row) : null;
}
