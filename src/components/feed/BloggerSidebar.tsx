"use client";

import React, { useState } from "react";
import { Plus, RefreshCw, Trash2, Users } from "lucide-react";
import type { FollowedBlogger } from "@/server/feed/types";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { BloggerAvatar } from "./BloggerAvatar";

interface BloggerSidebarProps {
  bloggers: FollowedBlogger[];
  selectedUid: string | null;
  loading: boolean;
  refreshingUid: string | null;
  adding: boolean;
  error: string | null;
  onSelectUid: (uid: string | null) => void;
  onAddBlogger: (input: string) => Promise<boolean>;
  onRefreshBlogger: (uid: string | null) => void;
  onRemoveBlogger: (uid: string) => void;
}

function formatUpdatedAt(ts: number | null): string {
  if (!ts) return "未同步";
  const date = new Date(ts * 1000);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function BloggerSidebar({
  bloggers,
  selectedUid,
  loading,
  refreshingUid,
  adding,
  error,
  onSelectUid,
  onAddBlogger,
  onRefreshBlogger,
  onRemoveBlogger,
}: BloggerSidebarProps) {
  const [input, setInput] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || adding) return;
    setLocalError(null);
    const ok = await onAddBlogger(trimmed);
    if (ok) {
      setInput("");
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-sidebar text-sidebar-foreground">
      <form onSubmit={(e) => void handleSubmit(e)} className="shrink-0 space-y-2 px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <input
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder="粘贴微博主页链接或 UID"
            disabled={adding}
            className="h-8 min-w-0 flex-1 rounded-lg bg-muted px-2.5 text-2xs text-foreground placeholder:text-muted-foreground outline-none focus:ring-2 focus:ring-primary/35"
          />
          <Button
            type="submit"
            size="sm"
            disabled={adding || !input.trim()}
            className="h-8 shrink-0 px-2.5 text-2xs"
          >
            {adding ? <Spinner className="size-3.5" /> : <Plus className="size-3.5" />}
            关注
          </Button>
        </div>
        {(localError || error) && (
          <p role="alert" className="text-3xs leading-snug text-destructive">
            {localError || error}
          </p>
        )}
      </form>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        <button
          type="button"
          onClick={() => onSelectUid(null)}
          className={`group flex h-[34px] w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs transition-colors ${
            selectedUid === null
              ? "bg-card font-medium text-primary shadow-xs"
              : "text-foreground hover:bg-surface-hover"
          }`}
        >
          <Users className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">全部关注博主</span>
          <span className="text-3xs text-muted-foreground">{bloggers.length}</span>
        </button>

        <div className="mt-2 space-y-0.5">
          {loading && bloggers.length === 0 ? (
            <div className="flex items-center justify-center py-8 text-2xs text-muted-foreground">
              <Spinner className="mr-1.5 size-3.5" /> 正在加载博主列表…
            </div>
          ) : bloggers.length === 0 ? (
            <p className="px-2.5 py-6 text-2xs leading-relaxed text-muted-foreground">
              暂无关注博主。在上方粘贴任意微博主页链接（如 weibo.com/u/1401527553）即可拉取动态。
            </p>
          ) : (
            bloggers.map((blogger) => {
              const selected = selectedUid === blogger.uid;
              const isRefreshing = refreshingUid === blogger.uid;
              return (
                <div
                  key={blogger.uid}
                  className={`group flex h-[34px] items-center gap-2 rounded-lg px-2.5 transition-colors ${
                    selected
                      ? "bg-card font-medium text-primary shadow-xs"
                      : "text-foreground hover:bg-surface-hover"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectUid(blogger.uid)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <BloggerAvatar name={blogger.screenName} url={blogger.avatarUrl} sizeClass="size-4" />
                    <span className="min-w-0 flex-1 truncate text-xs">{blogger.screenName}</span>
                  </button>
                  <span className="shrink-0 text-3xs text-muted-foreground group-hover:hidden">
                    {formatUpdatedAt(blogger.lastFetchedAt)}
                  </span>
                  <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex">
                    <button
                      type="button"
                      title="刷新该博主最新动态"
                      aria-label={`刷新 ${blogger.screenName}`}
                      disabled={isRefreshing}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRefreshBlogger(blogger.uid);
                      }}
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <RefreshCw className={`size-3 ${isRefreshing ? "animate-spin" : ""}`} />
                    </button>
                    <button
                      type="button"
                      title="移除关注"
                      aria-label={`移除 ${blogger.screenName}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onRemoveBlogger(blogger.uid);
                      }}
                      className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-destructive"
                    >
                      <Trash2 className="size-3" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
