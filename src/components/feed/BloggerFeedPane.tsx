"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  MessageCircle,
  MessageSquarePlus,
  PanelLeftOpen,
  RefreshCw,
  Search,
  ThumbsUp,
  X,
} from "lucide-react";
import type { BloggerPost, FollowedBlogger, PostComment } from "@/server/feed/types";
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
  sidebarCollapsed?: boolean;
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

const URL_PATTERN = /(https?:\/\/[^\s<>()[\]"'，。！？；：、]+)/g;

function RichWeiboText({ text }: { text: string }) {
  const parts = text.split(URL_PATTERN);
  return (
    <>
      {parts.map((part, idx) =>
        /^https?:\/\//.test(part) ? (
          <button
            key={idx}
            type="button"
            onClick={() => void openInAppPreview(part)}
            className="inline break-all text-left text-primary hover:underline"
          >
            {part}
          </button>
        ) : (
          <React.Fragment key={idx}>{part}</React.Fragment>
        )
      )}
    </>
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
  sidebarCollapsed,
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
          sidebarCollapsed ? "pl-[78px]" : "pl-5"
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
            {searchQuery
              ? "没有匹配该关键词的缓存微博。"
              : "还没有动态记录。先在左侧添加博主或点击右上角「手动刷新」。"}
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
                    <RichWeiboText text={body} />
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

                  {post.picUrls.length > 0 && (
                    <div className="mt-2.5 grid max-w-lg grid-cols-3 gap-1.5">
                      {post.picUrls.map((url, idx) => {
                        const proxied = `/api/avatar?url=${encodeURIComponent(url)}`;
                        return (
                          <button
                            key={url + idx}
                            type="button"
                            onClick={() => setPreviewImage(proxied)}
                            className="aspect-square overflow-hidden rounded-lg bg-muted"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={proxied} alt="" className="size-full object-cover" loading="lazy" />
                          </button>
                        );
                      })}
                    </div>
                  )}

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
                        <RichWeiboText text={rtBody} />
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
                          {commentState.comments.map((comment) => (
                            <div key={comment.id} className="space-y-1 text-2xs">
                              <div className="flex items-start gap-2">
                                <div className="min-w-0 flex-1 leading-relaxed">
                                  <span className="font-medium text-foreground">{comment.authorName}：</span>
                                  <span className="break-words text-secondary-foreground">
                                    <RichWeiboText text={comment.text} />
                                  </span>
                                </div>
                                {comment.likesCount > 0 && (
                                  <span className="inline-flex shrink-0 items-center gap-0.5 text-3xs text-muted-foreground">
                                    <ThumbsUp className="size-2.5" /> {comment.likesCount}
                                  </span>
                                )}
                              </div>
                              {comment.subComments.length > 0 && (
                                <div className="ml-3 space-y-1 rounded-md bg-card/70 px-2.5 py-1.5 text-3xs">
                                  {comment.subComments.map((sub) => (
                                    <div key={sub.id} className="leading-relaxed">
                                      <span className="font-medium text-foreground">{sub.authorName}：</span>
                                      <span className="break-words text-secondary-foreground">
                                        <RichWeiboText text={sub.text} />
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          ))}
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
