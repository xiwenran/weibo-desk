import type { BloggerPost, ExportDiscussionEntry, FollowedBlogger, PostComment } from "@/server/feed/types";

interface ApiErrorPayload {
  ok?: boolean;
  error?: { code?: string; message?: string };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => null)) as (T & ApiErrorPayload) | null;
  if (!response.ok || !data || data.ok === false) {
    throw new Error(data?.error?.message || `请求失败（HTTP ${response.status}）`);
  }
  return data;
}

export async function fetchFollowedBloggers(): Promise<FollowedBlogger[]> {
  const data = await requestJson<{ ok: true; bloggers: FollowedBlogger[] }>("/api/feed/bloggers");
  return data.bloggers ?? [];
}

export async function addFollowedBlogger(input: string): Promise<{ blogger: FollowedBlogger; savedCount: number }> {
  return requestJson("/api/feed/bloggers", {
    method: "POST",
    body: JSON.stringify({ input }),
  });
}

export async function deleteFollowedBlogger(uid: string): Promise<void> {
  await requestJson(`/api/feed/bloggers?uid=${encodeURIComponent(uid)}`, {
    method: "DELETE",
  });
}

export async function fetchBloggerPosts(params: { uid?: string | null; search?: string; limit?: number }): Promise<BloggerPost[]> {
  const query = new URLSearchParams();
  if (params.uid) query.set("uid", params.uid);
  if (params.search && params.search.trim()) query.set("search", params.search.trim());
  if (params.limit) query.set("limit", String(params.limit));
  const qs = query.toString();
  const data = await requestJson<{ ok: true; posts: BloggerPost[] }>(`/api/feed/posts${qs ? `?${qs}` : ""}`);
  return data.posts ?? [];
}

export async function refreshBloggerPosts(options: {
  uid?: string | null;
  page?: number;
  sinceId?: string;
  limit?: number;
} = {}): Promise<{
  totalSaved: number;
  fetchedBatchCount: number;
  nextSinceId: string | null;
  hasMore: boolean;
  posts: BloggerPost[];
}> {
  return requestJson("/api/feed/posts", {
    method: "POST",
    body: JSON.stringify({
      ...(options.uid ? { uid: options.uid } : {}),
      ...(options.page ? { page: options.page } : {}),
      ...(options.sinceId ? { sinceId: options.sinceId } : {}),
      ...(options.limit ? { limit: options.limit } : {}),
    }),
  });
}

export async function expandBloggerPost(postId: string, target: "all" | "main" | "retweet" = "all"): Promise<BloggerPost> {
  const data = await requestJson<{ ok: true; post: BloggerPost }>(
    `/api/feed/posts/${encodeURIComponent(postId)}?expand=1&target=${target}`
  );
  return data.post;
}

export async function fetchPostComments(
  postId: string,
  count = 20
): Promise<{ totalNumber: number; comments: PostComment[] }> {
  const data = await requestJson<{ ok: true; totalNumber: number; comments: PostComment[] }>(
    `/api/feed/posts/${encodeURIComponent(postId)}/comments?count=${count}`
  );
  return { totalNumber: data.totalNumber ?? data.comments.length, comments: data.comments ?? [] };
}

export interface NotesTargetsResponse {
  notesRoot: string;
  displayRoot: string;
  lastTargetDir: string;
  agentReadEnabled: boolean;
  readExcludedDirs: string[];
  targets: Array<{ label: string; relativeDir: string }>;
}

export async function fetchObsidianTargets(): Promise<NotesTargetsResponse> {
  return requestJson("/api/feed/export-obsidian");
}

export async function updateNotesRoot(notesRoot: string): Promise<NotesTargetsResponse> {
  return requestJson("/api/feed/export-obsidian", {
    method: "PATCH",
    body: JSON.stringify({ notesRoot }),
  });
}

export async function updateNotesReadPolicy(patch: {
  agentReadEnabled?: boolean;
  readExcludedDirs?: string[];
}): Promise<NotesTargetsResponse> {
  return requestJson("/api/feed/export-obsidian", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export async function exportDiscussionToInbox(payload: {
  title: string;
  postId?: string | null;
  notesRoot?: string;
  targetDir?: string;
  includeOriginal?: boolean;
  customMarkdown?: string;
  entries: ExportDiscussionEntry[];
}): Promise<{
  fileName: string;
  filePath: string;
  relativePath: string;
  notesRoot: string;
  displayRoot: string;
  displayPath: string;
}> {
  return requestJson("/api/feed/export-obsidian", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}
