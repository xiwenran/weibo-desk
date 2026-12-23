"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  MessageCircle,
  MessageSquarePlus,
  PanelLeftOpen,
  RefreshCw,
  Search,
  ThumbsUp,
  X,
} from "lucide-react";
import type {
  BloggerPost,
  FollowedBlogger,
  PostComment,
  PostImage,
  PostUrlLink,
} from "@/server/feed/types";
import { openInAppPreview } from "@/client/desktop/preview";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { BloggerAvatar } from "./BloggerAvatar";
import { fetchPostComments } from "./api";

interface BloggerFeedPaneProps {
  selectedBlogger: FollowedBlogger | null;
  posts: BloggerPost[];
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  expandingPostId: string | null;
  searchQuery: string;
  error: string | null;
  activeDiscussionPostId: string | null;
  needsLogin?: boolean;
  loginPending?: boolean;
  onLogin?: () => void;
  sidebarCollapsed?: boolean;
  overlayTrafficLights?: boolean;
  agentOpen?: boolean;
  onExpandSidebar?: () => void;
  onOpenAgent?: () => void;
  onSearchChange: (value: string) => void;
  onRefresh: () => void;
  onLoadMore: () => void;
  onExpandPost: (postId: string, target?: "all" | "main" | "retweet") => void;
  onDiscussPost: (post: BloggerPost) => void;
}

interface CommentState {
  open: boolean;
  loading: boolean;
  error: string | null;
  totalNumber: number;
  comments: PostComment[];
  loaded: boolean;
}

const URL_PATTERN = /(https?:\/\/[^\s<>()[\]"'，。！？；：、（）【】「」『』《》]+)/g;

function proxyFeedImage(url: string): string {
  return `/api/avatar?url=${encodeURIComponent(url)}`;
}

function normalizeLinkKey(url: string): string {
  return url.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function buildUrlLinkMap(urlLinks?: readonly PostUrlLink[]): Map<string, PostUrlLink> {
  const map = new Map<string, PostUrlLink>();
  if (!urlLinks) return map;
  for (const link of urlLinks) {
    const key = normalizeLinkKey(link.shortUrl);
    if (key && !map.has(key)) {
      map.set(key, link);
    }
  }
  return map;
}

function collectDisplayImages(options: {
  picItems?: readonly PostImage[];
  picUrls?: readonly string[];
  urlLinks?: readonly PostUrlLink[];
  text?: string;
}): PostImage[] {
  const result: PostImage[] = [];
  const seen = new Set<string>();
  const add = (item: PostImage) => {
    if (!item.largeUrl || seen.has(item.largeUrl)) return;
    seen.add(item.largeUrl);
    result.push(item);
  };

  if (options.picItems && options.picItems.length > 0) {
    for (const item of options.picItems) add(item);
  } else if (options.picUrls && options.picUrls.length > 0) {
    for (const url of options.picUrls) add({ thumbUrl: url, largeUrl: url });
  }

  if (options.urlLinks && options.urlLinks.length > 0) {
    const normalizedText = options.text ? options.text.replace(/^https?:\/\//gim, "") : null;
    for (const link of options.urlLinks) {
      if (!link.images.length) continue;
      if (normalizedText !== null) {
        const key = normalizeLinkKey(link.shortUrl);
        if (key && !normalizedText.includes(key)) continue;
      }
      for (const img of link.images) add(img);
    }
  }
  return result;
}

function RichWeiboText({
  text,
  urlLinks,
  onPreviewImage,
}: {
  text: string;
  urlLinks?: readonly PostUrlLink[];
  onPreviewImage: (proxiedUrl: string) => void;
}) {
  const parts = text.split(URL_PATTERN);
  const linkMap = buildUrlLinkMap(urlLinks);
  return (
    <>
      {parts.map((part, idx) => {
        if (!/^https?:\/\//.test(part)) {
          return <React.Fragment key={idx}>{part}</React.Fragment>;
        }
        const meta = linkMap.get(normalizeLinkKey(part));
        if (meta && meta.images.length > 0) {
          const first = meta.images[0];
          const label = meta.title || "查看图片";
          return (
            <button
              key={idx}
              type="button"
              onClick={() => onPreviewImage(proxyFeedImage(first.largeUrl))}
              title="点击查看原图"
              className="mx-0.5 inline-flex items-center gap-0.5 align-baseline font-medium text-primary hover:underline"
            >
              <ImageIcon className="inline size-3 shrink-0 self-center" aria-hidden />
              <span>{meta.images.length > 1 ? `${label} (${meta.images.length})` : label}</span>
            </button>
          );
        }
        if (meta) {
          const targetUrl = meta.longUrl || part;
          const label = meta.title || part;
          return (
            <button
              key={idx}
              type="button"
              onClick={() => void openInAppPreview(targetUrl)}
              title={targetUrl}
              className="mx-0.5 inline-flex items-center gap-0.5 break-all text-left align-baseline text-primary hover:underline"
            >
              <Link2 className="inline size-3 shrink-0 self-center" aria-hidden />
              <span>{label}</span>
            </button>
          );
        }
        return (
          <button
            key={idx}
            type="button"
            onClick={() => void openInAppPreview(part)}
            className="inline break-all text-left text-primary hover:underline"
          >
            {part}
          </button>
        );
      })}
    </>
  );
}

function PostImageGrid({
  images,
  onPreviewImage,
  compact = false,
}: {
  images: readonly PostImage[];
  onPreviewImage: (proxiedUrl: string) => void;
  compact?: boolean;
}) {
  if (images.length === 0) return null;
  if (images.length === 1) {
    const img = images[0];
    return (
      <div className={compact ? "mt-2" : "mt-2.5"}>
        <button
          type="button"
          onClick={() => onPreviewImage(proxyFeedImage(img.largeUrl))}
          className="block overflow-hidden rounded-lg bg-muted/60 transition-opacity hover:opacity-95"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={proxyFeedImage(img.thumbUrl)}
            alt=""
            className={`block w-auto max-w-full rounded-lg object-contain ${
              compact ? "max-h-44" : "max-h-60"
            }`}
            loading="lazy"
          />
        </button>
      </div>
    );
  }
  return (
    <div className={`${compact ? "mt-2 max-w-md" : "mt-2.5 max-w-lg"} grid grid-cols-3 gap-1.5`}>
      {images.map((img, idx) => (
        <button
          key={img.largeUrl + idx}
          type="button"
          onClick={() => onPreviewImage(proxyFeedImage(img.largeUrl))}
          className="aspect-square overflow-hidden rounded-lg bg-muted"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={proxyFeedImage(img.thumbUrl)} alt="" className="size-full object-cover" loading="lazy" />
        </button>
      ))}
    </div>
  );
}

function formatPostTime(ts: number): string {
  const date = new Date(ts * 1000);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const min = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

export function BloggerFeedPane({
  selectedBlogger,
  posts,
  loading,
  refreshing,
  loadingMore,
  hasMore,
  expandingPostId,
  searchQuery,
  error,
  activeDiscussionPostId,
  needsLogin = false,
  loginPending = false,
  onLogin,
  sidebarCollapsed,
  overlayTrafficLights = false,
  agentOpen,
  onExpandSidebar,
  onOpenAgent,
  onSearchChange,
  onRefresh,
  onLoadMore,
  onExpandPost,
  onDiscussPost,
}: BloggerFeedPaneProps) {
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [commentsMap, setCommentsMap] = useState<Record<string, CommentState>>({});
  const loadMoreRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!previewImage) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPreviewImage(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [previewImage]);

  useEffect(() => {
    const sentinel = loadMoreRef.current;
    if (!sentinel || !hasMore || loadingMore || refreshing || searchQuery.trim().length > 0 || posts.length === 0) {
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: "240px" }
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, refreshing, searchQuery, posts.length, onLoadMore]);

  const toggleComments = async (post: BloggerPost) => {
    const existing = commentsMap[post.postId];
    if (existing?.open) {
      setCommentsMap((prev) => ({
        ...prev,
        [post.postId]: { ...existing, open: false },
      }));
      return;
    }
    if (existing?.loaded) {
      setCommentsMap((prev) => ({
        ...prev,
        [post.postId]: { ...existing, open: true },
      }));
      return;
    }
    setCommentsMap((prev) => ({
      ...prev,
      [post.postId]: {
        open: true,
        loading: true,
        error: null,
        totalNumber: post.commentsCount,
        comments: [],
        loaded: false,
      },
    }));
    try {
      const res = await fetchPostComments(post.postId, 20);
      setCommentsMap((prev) => ({
        ...prev,
        [post.postId]: {
          open: true,
          loading: false,
          error: null,
          totalNumber: res.totalNumber,
          comments: res.comments,
          loaded: true,
        },
      }));
    } catch (err) {
      setCommentsMap((prev) => ({
        ...prev,
        [post.postId]: {
          open: true,
          loading: false,
          error: err instanceof Error ? err.message : "加载评论失败",
          totalNumber: post.commentsCount,
          comments: [],
          loaded: false,
        },
      }));
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background text-foreground">
      <header
        data-tauri-drag-region
        className={`flex h-14 shrink-0 items-center gap-2 bg-card pr-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
          overlayTrafficLights ? "pl-[78px]" : "pl-5"
        }`}
      >
        {sidebarCollapsed && onExpandSidebar && (
          <Button
            type="button"
            size="icon-xs"
            variant="ghost"
            onClick={onExpandSidebar}
            title="展开左侧栏"
            aria-label="展开左侧栏"
            className="shrink-0 text-muted-foreground hover:text-foreground"
          >
            <PanelLeftOpen className="size-4" />
          </Button>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold text-foreground">
            {selectedBlogger ? selectedBlogger.screenName : "全部关注博主"}
          </h2>
          {selectedBlogger?.description && (
            <p className="truncate text-3xs text-muted-foreground">{selectedBlogger.description}</p>
          )}
        </div>
        <div className="relative flex w-48 items-center">
          <Search className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="搜本机缓存动态…"
            className="h-8 w-full rounded-lg bg-muted pr-7 pl-8 text-2xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-primary/35"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange("")}
              className="absolute right-2 text-muted-foreground hover:text-foreground"
              aria-label="清空搜索"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-muted px-2.5 text-2xs font-medium text-secondary-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
          {refreshing ? "拉取中" : "手动刷新"}
        </button>
        {!agentOpen && onOpenAgent && (
          <button
            type="button"
            onClick={onOpenAgent}
            title="展开 Agent 侧栏"
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-2xs font-medium text-primary transition-colors hover:bg-primary/15"
          >
            <Bot className="size-3.5" />
            问 Agent
          </button>
        )}
      </header>

      {error && (
        <div role="alert" className="mx-4 mt-3 rounded-lg bg-destructive/10 px-3 py-2 text-2xs text-destructive">
          {error}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
        {loading && posts.length === 0 ? (
          <div className="flex items-center justify-center py-16 text-xs text-muted-foreground">
            <Spinner className="mr-2 size-4" /> 正在读取本地缓存动态…
          </div>
        ) : posts.length === 0 ? (
          <div className="mx-auto max-w-md py-16 text-center text-xs leading-relaxed text-muted-foreground">
            {needsLogin && onLogin ? (
              <div className="flex flex-col items-center gap-3">
                <p>尚未登录微博，或登录态已过期。登录后即可拉取关注博主动态与私信群聊。</p>
                <Button type="button" size="sm" disabled={loginPending} onClick={onLogin}>
                  {loginPending ? (
                    <>
                      <Spinner className="size-3.5" /> 正在打开登录窗口…
                    </>
                  ) : (
                    "登录微博"
                  )}
                </Button>
              </div>
            ) : searchQuery ? (
              "没有匹配该关键词的缓存微博。"
            ) : (
              "还没有动态记录。先在左侧添加博主或点击右上角「手动刷新」。"
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-3 pb-8">
            {posts.map((post) => {
              const body = post.longText || post.textRaw;
              const canExpandMain = post.isLongText && !post.longText;
              const isExpandingMain = expandingPostId === `${post.postId}:main` || expandingPostId === `${post.postId}:all`;
              const rt = post.retweet;
              const rtBody = rt ? rt.longText || rt.text : "";
              const canExpandRetweet = Boolean(
                rt && !rt.longText && rt.mblogid && (rt.isLongText || rt.text.length >= 90)
              );
              const isExpandingRt = expandingPostId === `${post.postId}:retweet`;
              const isActive = activeDiscussionPostId === post.postId;
              const commentState = commentsMap[post.postId];
              const mainImages = collectDisplayImages({
                picItems: post.picItems,
                picUrls: post.picUrls,
                urlLinks: post.urlLinks,
                text: body,
              });
              const retweetImages = rt
                ? collectDisplayImages({
                    picItems: rt.picItems,
                    picUrls: rt.picUrls,
                    urlLinks: rt.urlLinks,
                    text: rtBody,
                  })
                : [];

              return (
                <article
                  key={post.postId}
                  className={`rounded-xl bg-card p-4 shadow-[0_1px_3px_rgba(15,23,42,0.035)] transition-shadow ${
                    isActive ? "ring-2 ring-primary/40" : ""
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <BloggerAvatar name={post.authorName} url={post.authorAvatar} sizeClass="size-6" />
                    <span className="text-xs font-semibold text-foreground">{post.authorName}</span>
                    <span className="text-3xs text-muted-foreground">{formatPostTime(post.createdAtTs)}</span>
                    <button
                      type="button"
                      onClick={() => void openInAppPreview(post.sourceUrl)}
                      className="ml-auto inline-flex items-center gap-1 text-3xs text-muted-foreground hover:text-primary"
                    >
                      原微博 <ExternalLink className="size-3" />
                    </button>
                  </div>

                  <p className="mt-2.5 whitespace-pre-wrap break-words text-xs leading-[1.6] text-foreground">
                    <RichWeiboText text={body} urlLinks={post.urlLinks} onPreviewImage={setPreviewImage} />
                  </p>

                  {canExpandMain && (
                    <button
                      type="button"
                      disabled={isExpandingMain}
                      onClick={() => onExpandPost(post.postId, "main")}
                      className="mt-1.5 inline-flex items-center gap-1 text-2xs font-medium text-primary hover:underline"
                    >
                      {isExpandingMain ? (
                        <>
                          <Spinner className="size-3" /> 正在展开长文…
                        </>
                      ) : (
                        <>
                          展开长文全文 <ChevronDown className="size-3.5" />
                        </>
                      )}
                    </button>
                  )}

                  <PostImageGrid images={mainImages} onPreviewImage={setPreviewImage} />

                  {rt && (
                    <div className="mt-3 rounded-lg bg-muted/70 p-3">
                      <div className="flex items-center justify-between gap-2 text-3xs text-muted-foreground">
                        <span className="font-medium text-foreground">@{rt.authorName}</span>
                        <button
                          type="button"
                          onClick={() => void openInAppPreview(rt.sourceUrl)}
                          className="inline-flex items-center gap-0.5 hover:text-primary"
                        >
                          原博 <ExternalLink className="size-3" />
                        </button>
                      </div>
                      <p className="mt-1.5 whitespace-pre-wrap break-words text-2xs leading-[1.55] text-secondary-foreground">
                        <RichWeiboText
                          text={rtBody}
                          urlLinks={rt.urlLinks ?? post.urlLinks}
                          onPreviewImage={setPreviewImage}
                        />
                      </p>
                      {canExpandRetweet && (
                        <button
                          type="button"
                          disabled={isExpandingRt}
                          onClick={() => onExpandPost(post.postId, "retweet")}
                          className="mt-1.5 inline-flex items-center gap-1 text-3xs font-medium text-primary hover:underline"
                        >
                          {isExpandingRt ? (
                            <>
                              <Spinner className="size-3" /> 正在展开原博全文…
                            </>
                          ) : (
                            <>
                              展开原博全文 <ChevronDown className="size-3" />
                            </>
                          )}
                        </button>
                      )}
                      <PostImageGrid images={retweetImages} onPreviewImage={setPreviewImage} compact />
                    </div>
                  )}

                  <div className="mt-3 flex items-center justify-between gap-2 pt-1">
                    <div className="flex items-center gap-3 text-3xs text-muted-foreground">
                      <span>转发 {post.repostsCount}</span>
                      <button
                        type="button"
                        onClick={() => void toggleComments(post)}
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 transition-colors ${
                          commentState?.open
                            ? "bg-accent font-medium text-primary"
                            : "hover:bg-surface-hover hover:text-foreground"
                        }`}
                      >
                        <MessageCircle className="size-3" />
                        评论 {post.commentsCount}
                        {commentState?.open ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
                      </button>
                      <span>赞 {post.attitudesCount}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDiscussPost(post)}
                      className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-2xs font-medium transition-colors ${
                        isActive
                          ? "bg-accent text-primary"
                          : "bg-muted text-secondary-foreground hover:bg-accent hover:text-primary"
                      }`}
                    >
                      <MessageSquarePlus className="size-3.5" />
                      {isActive ? "已在讨论" : "带入讨论"}
                    </button>
                  </div>

                  {commentState?.open && (
                    <div className="mt-3 rounded-lg bg-muted/50 p-3">
                      {commentState.loading ? (
                        <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                          <Spinner className="size-3.5" /> 正在加载热门评论…
                        </div>
                      ) : commentState.error ? (
                        <p className="text-2xs text-destructive">{commentState.error}</p>
                      ) : commentState.comments.length === 0 ? (
                        <p className="text-2xs text-muted-foreground">暂无可见评论。</p>
                      ) : (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between text-3xs text-muted-foreground">
                            <span>热门评论（共 {commentState.totalNumber} 条）</span>
                          </div>
                          {commentState.comments.map((comment) => {
                            const commentImages = collectDisplayImages({
                              picItems: comment.picItems,
                              urlLinks: comment.urlLinks,
                              text: comment.text,
                            });
                            return (
                              <div key={comment.id} className="space-y-1 text-2xs">
                                <div className="flex items-start gap-2">
                                  <div className="min-w-0 flex-1 leading-relaxed">
                                    <span className="font-medium text-foreground">{comment.authorName}：</span>
                                    <span className="break-words text-secondary-foreground">
                                      <RichWeiboText
                                        text={comment.text}
                                        urlLinks={comment.urlLinks}
                                        onPreviewImage={setPreviewImage}
                                      />
                                    </span>
                                    <PostImageGrid images={commentImages} onPreviewImage={setPreviewImage} compact />
                                  </div>
                                  {comment.likesCount > 0 && (
                                    <span className="inline-flex shrink-0 items-center gap-0.5 text-3xs text-muted-foreground">
                                      <ThumbsUp className="size-2.5" /> {comment.likesCount}
                                    </span>
                                  )}
                                </div>
                                {comment.subComments.length > 0 && (
                                  <div className="ml-3 space-y-1 rounded-md bg-card/70 px-2.5 py-1.5 text-3xs">
                                    {comment.subComments.map((sub) => {
                                      const subImages = collectDisplayImages({
                                        picItems: sub.picItems,
                                        urlLinks: sub.urlLinks,
                                        text: sub.text,
                                      });
                                      return (
                                        <div key={sub.id} className="leading-relaxed">
                                          <span className="font-medium text-foreground">{sub.authorName}：</span>
                                          <span className="break-words text-secondary-foreground">
                                            <RichWeiboText
                                              text={sub.text}
                                              urlLinks={sub.urlLinks}
                                              onPreviewImage={setPreviewImage}
                                            />
                                          </span>
                                          <PostImageGrid images={subImages} onPreviewImage={setPreviewImage} compact />
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}

            {!searchQuery.trim() && (
              <div ref={loadMoreRef} className="flex flex-col items-center justify-center py-4">
                {loadingMore ? (
                  <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                    <Spinner className="size-3.5" /> 正在拉取更早动态…
                  </span>
                ) : hasMore ? (
                  <button
                    type="button"
                    onClick={onLoadMore}
                    className="rounded-lg bg-card px-4 py-2 text-2xs font-medium text-secondary-foreground shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-colors hover:bg-accent hover:text-primary"
                  >
                    加载更早动态（已加载 {posts.length} 条）
                  </button>
                ) : (
                  <span className="text-3xs text-muted-foreground">已加载全部可见动态（共 {posts.length} 条）</span>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {previewImage && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-6"
          onClick={() => setPreviewImage(null)}
        >
          <button
            type="button"
            onClick={() => setPreviewImage(null)}
            aria-label="关闭预览"
            className="fixed top-4 right-4 rounded-full bg-black/50 p-2 text-white transition-colors hover:bg-black/75"
          >
            <X className="size-4" />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={previewImage}
            alt=""
            className="max-h-full max-w-full rounded-lg object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
}
