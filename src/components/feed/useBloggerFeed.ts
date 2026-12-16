"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BloggerPost, FollowedBlogger } from "@/server/feed/types";
import {
  addFollowedBlogger,
  deleteFollowedBlogger,
  expandBloggerPost,
  fetchBloggerPosts,
  fetchFollowedBloggers,
  refreshBloggerPosts,
} from "./api";

export function useBloggerFeed(accountId: string, active: boolean) {
  const [bloggers, setBloggers] = useState<FollowedBlogger[]>([]);
  const [posts, setPosts] = useState<BloggerPost[]>([]);
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loadingBloggers, setLoadingBloggers] = useState(false);
  const [loadingPosts, setLoadingPosts] = useState(false);
  const [adding, setAdding] = useState(false);
  const [refreshingUid, setRefreshingUid] = useState<string | null>(null);
  const [refreshingFeed, setRefreshingFeed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [expandingPostId, setExpandingPostId] = useState<string | null>(null);
  const [sidebarError, setSidebarError] = useState<string | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);

  const pageMap = useRef<Record<string, number>>({});
  const sinceIdMap = useRef<Record<string, string | undefined>>({});

  const loadBloggers = useCallback(async () => {
    if (!accountId) return;
    setLoadingBloggers(true);
    setSidebarError(null);
    try {
      const list = await fetchFollowedBloggers();
      setBloggers(list);
    } catch (error) {
      setSidebarError(error instanceof Error ? error.message : "加载博主列表失败");
    } finally {
      setLoadingBloggers(false);
    }
  }, [accountId]);

  const loadPosts = useCallback(
    async (uid: string | null, search: string, limit = 200) => {
      if (!accountId) return;
      setLoadingPosts(true);
      setFeedError(null);
      try {
        const list = await fetchBloggerPosts({ uid, search, limit });
        setPosts(list);
      } catch (error) {
        setFeedError(error instanceof Error ? error.message : "加载缓存动态失败");
      } finally {
        setLoadingPosts(false);
      }
    },
    [accountId]
  );

  useEffect(() => {
    if (!active || !accountId) return;
    void loadBloggers();
  }, [active, accountId, loadBloggers]);

  useEffect(() => {
    if (!active || !accountId) return;
    setHasMore(true);
    const timer = setTimeout(() => {
      void loadPosts(selectedUid, searchQuery);
    }, searchQuery ? 200 : 0);
    return () => clearTimeout(timer);
  }, [active, accountId, selectedUid, searchQuery, loadPosts]);

  const handleAddBlogger = useCallback(
    async (input: string): Promise<{ ok: boolean; message?: string }> => {
      setAdding(true);
      setSidebarError(null);
      try {
        const { blogger, savedCount } = await addFollowedBlogger(input);
        pageMap.current[blogger.uid] = 1;
        sinceIdMap.current[blogger.uid] = undefined;
        await loadBloggers();
        setSelectedUid(blogger.uid);
        await loadPosts(blogger.uid, "");
        setSearchQuery("");
        setHasMore(true);
        return { ok: true, message: `已关注 ${blogger.screenName}，同步 ${savedCount} 条动态` };
      } catch (error) {
        const message = error instanceof Error ? error.message : "添加博主失败";
        setSidebarError(message);
        return { ok: false, message };
      } finally {
        setAdding(false);
      }
    },
    [loadBloggers, loadPosts]
  );

  const handleRemoveBlogger = useCallback(
    async (uid: string) => {
      setSidebarError(null);
      try {
        await deleteFollowedBlogger(uid);
        if (selectedUid === uid) setSelectedUid(null);
        await loadBloggers();
        await loadPosts(selectedUid === uid ? null : selectedUid, searchQuery);
      } catch (error) {
        setSidebarError(error instanceof Error ? error.message : "移除博主失败");
      }
    },
    [loadBloggers, loadPosts, searchQuery, selectedUid]
  );

  const handleRefresh = useCallback(
    async (targetUid?: string | null): Promise<{ ok: boolean; message?: string }> => {
      const uid = targetUid === undefined ? selectedUid : targetUid;
      const scopeKey = uid ?? "__all__";
      setFeedError(null);
      setRefreshingFeed(true);
      if (uid) setRefreshingUid(uid);
      try {
        const result = await refreshBloggerPosts({ uid, page: 1, limit: 200 });
        pageMap.current[scopeKey] = 1;
        sinceIdMap.current[scopeKey] = result.nextSinceId ?? undefined;
        setHasMore(result.hasMore);
        await loadBloggers();
        await loadPosts(selectedUid, searchQuery, 200);
        return { ok: true, message: `刷新完成，更新 ${result.totalSaved} 条动态` };
      } catch (error) {
        const message = error instanceof Error ? error.message : "刷新失败";
        setFeedError(message);
        return { ok: false, message };
      } finally {
        setRefreshingFeed(false);
        setRefreshingUid(null);
      }
    },
    [loadBloggers, loadPosts, searchQuery, selectedUid]
  );

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || refreshingFeed || !hasMore || searchQuery.trim().length > 0) return;
    if (bloggers.length === 0) return;

    const effectiveUid = selectedUid ?? (bloggers.length === 1 ? bloggers[0].uid : null);
    const scopeKey = effectiveUid ?? "__all__";
    const nextPage = (pageMap.current[scopeKey] ?? Math.max(1, Math.ceil(posts.length / 20))) + 1;
    const prevCount = posts.length;

    setLoadingMore(true);
    setFeedError(null);
    try {
      const result = await refreshBloggerPosts({
        uid: effectiveUid,
        page: nextPage,
        sinceId: sinceIdMap.current[scopeKey],
        limit: Math.min(500, Math.max(200, posts.length + 60)),
      });
      pageMap.current[scopeKey] = nextPage;
      sinceIdMap.current[scopeKey] = result.nextSinceId ?? undefined;
      setPosts(result.posts);
      const grew = result.posts.length > prevCount;
      setHasMore(result.hasMore && (grew || result.fetchedBatchCount > 0));
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : "加载更早动态失败");
    } finally {
      setLoadingMore(false);
    }
  }, [bloggers, hasMore, loadingMore, posts.length, refreshingFeed, searchQuery, selectedUid]);

  const handleExpandPost = useCallback(async (postId: string, target: "all" | "main" | "retweet" = "all") => {
    setExpandingPostId(`${postId}:${target}`);
    try {
      const expanded = await expandBloggerPost(postId, target);
      setPosts((previous) => previous.map((item) => (item.postId === postId ? expanded : item)));
    } catch (error) {
      setFeedError(error instanceof Error ? error.message : "展开长文失败");
    } finally {
      setExpandingPostId(null);
    }
  }, []);

  const selectedBlogger = selectedUid ? bloggers.find((b) => b.uid === selectedUid) ?? null : null;

  return {
    bloggers,
    posts,
    selectedUid,
    selectedBlogger,
    searchQuery,
    loadingBloggers,
    loadingPosts,
    adding,
    refreshingUid,
    refreshingFeed,
    loadingMore,
    hasMore,
    expandingPostId,
    sidebarError,
    feedError,
    setSelectedUid,
    setSearchQuery,
    handleAddBlogger,
    handleRemoveBlogger,
    handleRefresh,
    handleLoadMore,
    handleExpandPost,
  };
}
