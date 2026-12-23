"use client";

import React, { useState, useCallback, useRef, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { Bot, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { IMFilterType, IMSettings, type WeiboMessage } from "@/types/im";
import { DEFAULT_SETTINGS } from "@/client/im/notifications";
import { useImController } from "@/client/im/useImController";
import { useAccountProfile } from "@/client/im/useAccountProfile";
import { renewWeiboSession, startWeiboLogin, weiboLogout } from "@/client/desktop/login";
import { ConversationList } from "@/components/im/ConversationList";
import { MessagePane } from "@/components/im/MessagePane";
import { GroupSettings } from "@/components/im/GroupSettings";
import { desktopReminderDraft } from "@/domain/im/group-notifications";
import { MessageComposer, type ComposerActions } from "@/components/im/MessageComposer";
import { HistoryDialog } from "@/components/backup/HistoryDialog";
import { backupRequest } from "@/components/backup/api";
import { SettingsModal } from "@/components/im/SettingsModal";
import { NotificationToastContainer, ToastItem } from "@/components/im/NotificationToast";
import { BloggerSidebar } from "@/components/feed/BloggerSidebar";
import { BloggerFeedPane } from "@/components/feed/BloggerFeedPane";
import { useBloggerFeed } from "@/components/feed/useBloggerFeed";
import type { ExternalAgentPrompt } from "@/components/agent/AgentPanel";
import type { BloggerPost } from "@/server/feed/types";
import type { ConversationKey } from "@/types/api";

// The first layout uses this device's saved widths and expanded state.
const WorkspacePanels = dynamic(() => import("@/components/im/WorkspacePanels"), { ssr: false });

type HomeToast = ToastItem & { toastSession?: symbol };

/** The IM controller carries the key as a plain string; the agent API wants the union. */
function toConversationKey(value: string | null): ConversationKey | null {
  if (!value) {
    return null;
  }
  return value.startsWith("group:") || value.startsWith("dm:") ? (value as ConversationKey) : null;
}

const subscribeNoop = () => () => {};
const getIsMacClient = () =>
  typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent);
const getIsMacServer = () => false;

export default function Home() {
  const isMac = useSyncExternalStore(subscribeNoop, getIsMacClient, getIsMacServer);
  const [workspaceTab, setWorkspaceTab] = useState<"im" | "feed">("feed");
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [externalPrompt, setExternalPrompt] = useState<ExternalAgentPrompt | null>(null);
  const [activePost, setActivePost] = useState<{ id: string; title: string } | null>(null);
  const promptNonce = useRef(0);
  const [filter, setFilter] = useState<IMFilterType>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [settings, setSettings] = useState<IMSettings>(DEFAULT_SETTINGS);
  const [toasts, setToasts] = useState<HomeToast[]>([]);
  const nextToastId = useRef(0);
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [rowSettings, setRowSettings] = useState<{ account: string; id: string; button: HTMLButtonElement } | null>(null);
  const [loginPending, setLoginPending] = useState<boolean>(false);
  const [messageJump, setMessageJump] = useState<{ key: ConversationKey; messageId: string } | null>(null);
  const [archivedJump, setArchivedJump] = useState<{ account: string; key: string; id: string } | null>(null);
  const messageJumpRequest = useRef(0);
  const composer = useRef<ComposerActions>(null);
  const replyToMessage = useCallback((message: WeiboMessage) => composer.current?.reply(message), []);
  const addToast = useCallback((toastData: Omit<HomeToast, "id">) => {
    const generatedId = "toast-" + ++nextToastId.current;
    setToasts((previousToasts) => [...previousToasts, { ...toastData, id: generatedId }]);
    setTimeout(() => {
      setToasts((previousToasts) =>
        previousToasts.filter((existingToast) => existingToast.id !== generatedId)
      );
    }, 4000);
  }, []);

  const handleDismissToast = useCallback((toastId: string) => {
    setToasts((previousToasts) =>
      previousToasts.filter((existingToast) => existingToast.id !== toastId)
    );
  }, []);

  const handleOpenSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);

  const {
    accountId,
    toastSession,
    contacts,
    contactsLoading,
    contactsError,
    contactsErrorCode,
    selectedKey,
    selectedContact,
    activeState,
    upstream,
    selectConversation,
    locateMessage,
    locateQuote,
    loadHistory,
    extendHistory,
    markCurrentConversationAsRead,
    readBlockedReason,
    retryActiveConversationMessages,
    retryContacts,
    sendMessage,
    setLike,
    sessionChanged,
    toggleMute,
    saveDesktopReminder,
    bannerFilterSaved,
  } = useImController({
    settings,
    onToast: addToast,
    renewSession: renewWeiboSession,
  });

  const handleToggleGlobalDnd = useCallback(() => {
    const nextDndState = !settings.doNotDisturb;
    addToast({
      title: "全局免打扰设置",
      body: nextDndState
        ? "🔕 全局免打扰已开启，所有普通消息将静音并不再弹窗"
        : "🔔 全局免打扰已关闭，恢复正常系统通知",
    });
    setSettings((previousSettings) => ({
      ...previousSettings,
      doNotDisturb: nextDndState,
    }));
  }, [settings.doNotDisturb, addToast]);

  const handleLogin = useCallback(() => {
    setLoginPending(true);
    void startWeiboLogin()
      .then((outcome) => {
        if (outcome.status === "ok") {
          // Discard old account requests before loading the newly verified session.
          sessionChanged();
          return;
        }
        if (outcome.status === "unsupported") {
          addToast({ title: "登录微博", body: "请在桌面版应用中登录，浏览器无法读取微博登录态。" });
          return;
        }
        if (outcome.status === "failed") {
          addToast({ title: "登录未完成", body: outcome.message });
        }
      })
      .finally(() => {
        setLoginPending(false);
      });
  }, [addToast, sessionChanged]);

  const handleLogout = useCallback(() => {
    void weiboLogout().then((outcome) => {
      if (outcome.status === "failed") {
        addToast({ title: "退出登录失败", body: outcome.message });
        return;
      }
      if (outcome.status === "unsupported") {
        addToast({ title: "退出登录", body: "请在桌面版应用中操作。" });
        return;
      }
      // Clear visible account data now, even if the next request is offline.
      sessionChanged(true);
    });
  }, [addToast, sessionChanged]);

  const currentUser = useAccountProfile(accountId);
  const feed = useBloggerFeed(accountId, workspaceTab === "feed");
  const handleSwitchTab = useCallback((next: "im" | "feed") => {
    setWorkspaceTab(next);
    if (next === "im") {
      setActivePost(null);
    }
  }, []);
  const handleDiscussPost = useCallback((post: BloggerPost) => {
    const title = `${post.authorName} · ${post.textRaw.replace(/\s+/g, " ").slice(0, 18)}`;
    setActivePost({ id: post.postId, title });
    setExternalPrompt({
      nonce: ++promptNonce.current,
      postId: post.postId,
      postTitle: title,
      authorName: post.authorName,
    });
  }, []);
  const handleClearActivePost = useCallback(() => setActivePost(null), []);
  const handleExportNotice = useCallback(
    (notice: { ok: boolean; message: string }) => {
      addToast({
        title: notice.ok ? "已写入笔记库" : "写入失败",
        body: notice.message,
      });
    },
    [addToast]
  );
  const rowGroup = rowSettings && rowSettings.account === accountId
    ? contacts.find(contact => contact.user.type === 2 && String(contact.user.id) === rowSettings.id) : undefined;
  const openRowSettings = useCallback((id: string, button: HTMLButtonElement) => {
    if (accountId) setRowSettings({ account: accountId, id, button });
  }, [accountId]);
  const paneKey = (accountId || "init") + ":" + (selectedKey || "none");
  const agentConversationKey = toConversationKey(selectedKey);
  const handleExtendHistory = useCallback(() => {
    void extendHistory();
  }, [extendHistory]);
  const handleOpenAgentMessage = useCallback((key: ConversationKey, messageId: string) => {
    const request = ++messageJumpRequest.current;
    setMessageJump(null);
    void locateMessage(key, messageId).then(async outcome => {
      if (messageJumpRequest.current !== request || outcome === "superseded") return;
      if (outcome === "found") {
        setWorkspaceTab("im");
        setMessageJump({ key, messageId });
      } else {
        if (outcome === "unavailable" && accountId) {
          const archived = await backupRequest<{ key: string }[]>(accountId, { action: "threads" }).catch(() => []);
          if (messageJumpRequest.current !== request) return;
          if (archived.some(thread => thread.key === key)) {
            setArchivedJump({ account: accountId, key, id: messageId });
            return;
          }
        }
        addToast({
          title: "定位原消息",
          body: outcome === "loading" ? "聊天记录正在加载，请稍后再点一次。" : "在可用的聊天记录中找不到这条消息。",
        });
      }
    });
  }, [accountId, addToast, locateMessage]);
  const handleMessageJump = useCallback(() => setMessageJump(null), []);

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-background font-sans text-secondary-foreground selection:bg-highlight selection:text-highlight-foreground">
      <WorkspacePanels
        key={accountId}
        contacts={contacts}
        conversationKey={workspaceTab === "im" ? agentConversationKey : null}
        conversationName={workspaceTab === "im" ? (selectedContact?.user.name ?? null) : null}
        onOpenMessage={handleOpenAgentMessage}
        sidebarCollapsed={sidebarCollapsed}
        agentOpen={agentOpen}
        onAgentOpenChange={setAgentOpen}
        externalPrompt={externalPrompt}
        activePostId={activePost?.id ?? null}
        activePostTitle={activePost?.title ?? null}
        onClearActivePost={handleClearActivePost}
        onExportNotice={handleExportNotice}
        conversations={
          <div className="flex h-full min-h-0 flex-col bg-sidebar">
            <div
              data-tauri-drag-region
              className={`flex h-14 shrink-0 items-center gap-1.5 bg-card pr-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${
                isMac ? "pl-[78px]" : "pl-3"
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1">
                <button
                  type="button"
                  data-testid="workspace-tab-feed"
                  onClick={() => handleSwitchTab("feed")}
                  className={`h-8 flex-1 rounded-lg text-2xs font-medium transition-colors ${
                    workspaceTab === "feed"
                      ? "bg-accent text-primary"
                      : "text-secondary-foreground hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  博主动态
                </button>
                <button
                  type="button"
                  data-testid="workspace-tab-im"
                  onClick={() => handleSwitchTab("im")}
                  className={`h-8 flex-1 rounded-lg text-2xs font-medium transition-colors ${
                    workspaceTab === "im"
                      ? "bg-accent text-primary"
                      : "text-secondary-foreground hover:bg-surface-hover hover:text-foreground"
                  }`}
                >
                  私信群聊
                </button>
              </div>
              <button
                type="button"
                onClick={() => setSidebarCollapsed(true)}
                title="收起左侧栏"
                aria-label="收起左侧栏"
                className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
              >
                <PanelLeftClose className="size-4" />
              </button>
            </div>
            {workspaceTab === "im" ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <ConversationList
                  contacts={contacts}
                  selectedKey={selectedKey}
                  onSelectKey={selectConversation}
                  onGroupSettings={openRowSettings}
                  filter={filter}
                  onFilterChange={setFilter}
                  searchQuery={searchQuery}
                  onSearchChange={setSearchQuery}
                  globalDnd={settings.doNotDisturb}
                  onToggleGlobalDnd={handleToggleGlobalDnd}
                  onOpenSettings={handleOpenSettings}
                  currentUser={currentUser}
                  contactsLoading={contactsLoading}
                  contactsError={contactsError}
                  contactsErrorCode={contactsErrorCode}
                  onLogin={handleLogin}
                  loginPending={loginPending}
                  upstream={upstream}
                  onRetryContacts={retryContacts}
                />
              </div>
            ) : (
              <BloggerSidebar
                bloggers={feed.bloggers}
                selectedUid={feed.selectedUid}
                loading={feed.loadingBloggers}
                refreshingUid={feed.refreshingUid}
                adding={feed.adding}
                error={feed.sidebarError}
                onSelectUid={feed.setSelectedUid}
                onAddBlogger={async (input) => {
                  const res = await feed.handleAddBlogger(input);
                  if (res.ok && res.message) {
                    addToast({ title: "关注博主", body: res.message });
                  }
                  return res.ok;
                }}
                onRefreshBlogger={(uid) => {
                  void feed.handleRefresh(uid).then((res) => {
                    if (res.message) {
                      addToast({ title: res.ok ? "动态已刷新" : "刷新提示", body: res.message });
                    }
                  });
                }}
                onRemoveBlogger={(uid) => void feed.handleRemoveBlogger(uid)}
              />
            )}
          </div>
        }
      >
        {workspaceTab === "im" ? (
          <div className="relative flex min-h-0 flex-1 flex-col">
            <MessagePane
              key={paneKey}
              overlayTrafficLights={isMac && sidebarCollapsed}
              leadingAction={
                sidebarCollapsed ? (
                  <button
                    type="button"
                    onClick={() => setSidebarCollapsed(false)}
                    title="展开左侧栏"
                    aria-label="展开左侧栏"
                    className="flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
                  >
                    <PanelLeftOpen className="size-4" />
                  </button>
                ) : undefined
              }
              trailingAction={
                !agentOpen ? (
                  <button
                    type="button"
                    onClick={() => setAgentOpen(true)}
                    title="展开 Agent 侧栏"
                    className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-2xs font-medium text-primary transition-colors hover:bg-primary/15"
                  >
                    <Bot className="size-3.5" />
                    问 Agent
                  </button>
                ) : undefined
              }
              onReply={replyToMessage}
              onLike={selectedKey?.startsWith("group:") ? setLike : undefined}
              locateQuote={locateQuote}
              accountId={accountId}
              contact={selectedContact}
              conversationKey={selectedKey}
              messages={activeState.messages}
              loading={activeState.loading}
              loadingHistory={activeState.loadingHistory}
              hasMoreHistory={activeState.hasMoreHistory}
              nextCursor={activeState.nextCursor}
              error={activeState.error}
              readState={activeState.readState}
              readError={activeState.readError}
              initialUnreadCount={activeState.initialUnreadCount}
              openingLatestId={activeState.openingLatestId}
              searchExtending={activeState.searchExtending}
              searchExtendError={activeState.searchExtendError}
              jumpToMessageId={messageJump?.key === selectedKey ? messageJump.messageId : undefined}
              onMessageJump={handleMessageJump}
              onLoadHistory={loadHistory}
              // `extendHistory` takes an optional target count, so the click event must not be
              // forwarded into it as one.
              onExtendHistory={handleExtendHistory}
              onSaveDesktopReminder={saveDesktopReminder}
              onBannerFilterSaved={bannerFilterSaved}
              onToggleMute={toggleMute}
              onMarkRead={markCurrentConversationAsRead}
              readBlockedReason={readBlockedReason}
              onRetryMessages={retryActiveConversationMessages}
              currentUser={currentUser}
            />
            {accountId && selectedKey && selectedContact && (
              <MessageComposer ref={composer} key={accountId} accountId={accountId} conversationKey={selectedKey} onSend={sendMessage} />
            )}
          </div>
        ) : (
          <BloggerFeedPane
            selectedBlogger={feed.selectedBlogger}
            posts={feed.posts}
            loading={feed.loadingPosts}
            refreshing={feed.refreshingFeed}
            loadingMore={feed.loadingMore}
            hasMore={feed.hasMore}
            expandingPostId={feed.expandingPostId}
            searchQuery={feed.searchQuery}
            error={feed.feedError}
            activeDiscussionPostId={activePost?.id ?? null}
            needsLogin={
              !accountId &&
              (contactsErrorCode === "SESSION_MISSING" || contactsErrorCode === "SESSION_EXPIRED")
            }
            loginPending={loginPending}
            onLogin={handleLogin}
            sidebarCollapsed={sidebarCollapsed}
            overlayTrafficLights={isMac && sidebarCollapsed}
            agentOpen={agentOpen}
            onExpandSidebar={() => setSidebarCollapsed(false)}
            onOpenAgent={() => setAgentOpen(true)}
            onSearchChange={feed.setSearchQuery}
            onRefresh={() => {
              void feed.handleRefresh().then((res) => {
                if (res.message) {
                  addToast({ title: res.ok ? "动态已刷新" : "刷新提示", body: res.message });
                }
              });
            }}
            onLoadMore={() => void feed.handleLoadMore()}
            onExpandPost={(postId, target) => void feed.handleExpandPost(postId, target)}
            onDiscussPost={handleDiscussPost}
          />
        )}
      </WorkspacePanels>

      {rowGroup && rowSettings && <GroupSettings key={rowSettings.account + ":" + rowSettings.id}
        accountId={rowSettings.account} id={rowSettings.id} name={rowGroup.user.name}
        fromRow={{ button: rowSettings.button, close: () => setRowSettings(null) }}
        filter={rowGroup.bannerFilter} onFilterSaved={bannerFilterSaved} onSaved={toggleMute}
        reminder={desktopReminderDraft(rowGroup)} onSaveDesktop={saveDesktopReminder} />}

      <SettingsModal
        isOpen={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={setSettings}
        accountId={accountId || null}
        contactsErrorCode={contactsErrorCode}
        onLogin={handleLogin}
        onLogout={handleLogout}
        loginPending={loginPending}
      />

      {archivedJump && accountId === archivedJump.account && <HistoryDialog account={accountId}
        initial={archivedJump} close={() => setArchivedJump(null)} />}

      <NotificationToastContainer
        toasts={toasts.filter(toast => toast.toastSession === undefined || toast.toastSession === toastSession)}
        onDismiss={handleDismissToast}
      />
    </div>
  );
}
