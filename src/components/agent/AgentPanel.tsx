"use client";

import type { WeiboContact } from "@/types/im";

import { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle, BookMarked, Bot, FileText, History, PanelRightClose, PanelRightOpen, Plus, RefreshCw, ShieldAlert, X,
} from "lucide-react";
import { ExportObsidianDialog } from "@/components/feed/ExportObsidianDialog";
import { useAgentController } from "@/client/agent/useAgentController";
import { AgentComposer } from "@/components/agent/AgentComposer";
import type { OpenAgentMessage } from "@/components/agent/AgentMarkdown";
import { AgentOptions } from "@/components/agent/AgentOptions";
import { AgentPromptDialog } from "@/components/agent/AgentPromptDialog";
import { AgentSessionList } from "@/components/agent/AgentSessionList";
import { AgentSettingsDialog } from "@/components/agent/AgentSettingsDialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { AgentPermissionRequest, AgentSessionView } from "@/client/agent/controller";
import type { ConversationKey } from "@/types/api";

// Keep the Markdown renderer off the initial IM route until a transcript opens.
const AgentTranscript = dynamic(
  () => import("@/components/agent/AgentTranscript").then((module) => module.AgentTranscript),
  { loading: () => <div className="min-h-0 flex-1" /> }
);

export interface ExternalAgentPrompt {
  nonce: number;
  postId: string;
  postTitle: string;
  authorName: string;
}

interface AgentPanelProps {
  contacts: WeiboContact[];
  open: boolean;
  onToggle: () => void;
  conversationKey: ConversationKey | null;
  conversationName: string | null;
  onOpenMessage?: OpenAgentMessage;
  externalPrompt?: ExternalAgentPrompt | null;
  activePostId?: string | null;
  activePostTitle?: string | null;
  onClearActivePost?: () => void;
  onExportNotice?: (notice: { ok: boolean; message: string }) => void;
}

function AgentSessionStatus({ view, reconnect }: { view: AgentSessionView; reconnect: () => void }) {
  if (view.phase === "connecting" || view.phase === "reconnecting") {
    return <p role="status" className="flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs text-muted-foreground">
      <Spinner className="size-3" /> {view.phase === "connecting" ? "正在连接 Agent" : "正在重新连接 Agent"}
    </p>;
  }
  if (view.phase !== "disconnected") return null;
  return (
    <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-1.5">
      <p role="status" data-testid="agent-disconnected" className="min-w-0 flex-1 break-words text-xs text-destructive">
        {view.error ?? "Agent 连接已断开"}
      </p>
      <Button type="button" variant="outline" size="xs" onClick={reconnect} data-testid="agent-reconnect">
        <RefreshCw className="size-3" /> 重新连接
      </Button>
    </div>
  );
}

const QUICK_PROMPTS = [
  { label: "总结聊天", prompt: "群里最近讨论了哪些核心议题？梳理各方的主要观点，并附上关键发言。" },
  { label: "提取待办", prompt: "这段聊天有哪些待办？列出事项、负责人和截止时间。" },
  { label: "查找消息", prompt: "帮我找这段聊天里关于「」的消息。" },
];

const POST_QUICK_PROMPTS = [
  { label: "拆解表达结构", prompt: "帮我拆解这条微博的核心观点、开篇钩子和表达结构，看看有哪些可借鉴的写作角度。" },
  { label: "结合评论区分析", prompt: "请结合这条微博的正文和热门评论区，帮我看看大家都在争论什么、有哪些容易被忽略的视角。" },
  { label: "提炼选题切口", prompt: "这条微博能延伸出哪 2-3 个适合普通人读的公众号/视频号选题切口？" },
];

function EmptyAgentPanel({
  scoped,
  creating,
  activePostTitle,
  onPrompt,
}: {
  scoped: boolean;
  creating: boolean;
  activePostTitle?: string | null;
  onPrompt(prompt: string): void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-5 py-8">
      <div className="w-full max-w-sm rounded-2xl bg-card p-5 shadow-[0_2px_10px_rgba(15,23,42,0.04)]">
        <div className="flex items-center gap-2.5">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent text-primary">
            <Bot className="size-4" aria-hidden />
          </div>
          <h2 className="text-base font-semibold text-foreground">
            {activePostTitle
              ? "想怎么拆解这条微博？"
              : scoped
                ? "想了解这段聊天的什么？"
                : "讨论微博或群聊"}
          </h2>
        </div>
        <p className="mt-2 text-2xs leading-relaxed text-muted-foreground">
          {activePostTitle
            ? "已关联该条微博，直接点下面快捷角度，或在下方输入你的想法。"
            : scoped
              ? "可直接提问，或从下面选一个快捷指令开始。"
              : "在「关注博主」点某条微博的「带入讨论」，或在「私信群聊」里直接提问。"}
        </p>
        {activePostTitle ? (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {POST_QUICK_PROMPTS.map(({ label, prompt }) => (
              <button
                key={label}
                type="button"
                disabled={creating}
                onClick={() => onPrompt(prompt)}
                className="rounded-lg bg-muted px-2.5 py-1.5 text-2xs text-secondary-foreground transition-colors hover:bg-accent hover:text-primary disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
        ) : scoped && (
          <div className="mt-3.5 flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map(({ label, prompt }) => (
              <button
                key={label}
                type="button"
                disabled={creating}
                onClick={() => onPrompt(prompt)}
                className="rounded-lg bg-muted px-2.5 py-1.5 text-2xs text-secondary-foreground transition-colors hover:bg-accent hover:text-primary disabled:opacity-50"
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PermissionRequests({
  requests,
  error,
  onResolve,
}: {
  requests: AgentPermissionRequest[];
  error: string | null;
  onResolve(requestId: string, optionId: string | null): Promise<void>;
}) {
  const [pending, setPending] = useState<string | null>(null);
  const resolve = async (requestId: string, optionId: string | null) => {
    setPending(requestId);
    try {
      await onResolve(requestId, optionId);
    } finally {
      setPending(null);
    }
  };
  if (!requests.length) return null;
  return (
    <div className="max-h-[30%] shrink-0 space-y-1 overflow-auto px-3 py-2">
      {requests.map((request) => (
        <div key={request.requestId} className="rounded-lg border border-border bg-card p-2"
          role="group" aria-label="Agent 权限请求" data-testid="agent-permission-request">
          <p className="flex items-start gap-1.5 text-xs font-medium">
            <ShieldAlert className="size-3.5 shrink-0 text-warning" /> {request.title}
          </p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {request.options.map((option) => (
              <Button key={option.id} type="button" size="xs" variant="outline" disabled={pending !== null}
                onClick={() => void resolve(request.requestId, option.id)}>{option.label}</Button>
            ))}
            <Button type="button" size="xs" variant="ghost" disabled={pending !== null}
              onClick={() => void resolve(request.requestId, null)}>取消请求</Button>
          </div>
        </div>
      ))}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

export function AgentPanel({
  contacts,
  open,
  onToggle,
  conversationKey,
  conversationName,
  onOpenMessage,
  externalPrompt,
  activePostId,
  activePostTitle,
  onClearActivePost,
  onExportNotice,
}: AgentPanelProps) {
  const { controller, snapshot } = useAgentController({ conversationKey, conversationName, enabled: open });
  const [historyOpen, setHistoryOpen] = useState(false);
  const [allHistory, setAllHistory] = useState(false);
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const lastPromptNonce = useRef<number>(0);

  useEffect(() => {
    if (!externalPrompt || externalPrompt.nonce === lastPromptNonce.current) return;
    lastPromptNonce.current = externalPrompt.nonce;
    setHistoryOpen(false);
    controller.openComposer();
    controller.setDraftScope([]);
    controller.updateDraft("");
    requestAnimationFrame(() => input.current?.focus());
  }, [externalPrompt, controller]);

  if (!open) {
    return (
      <div data-agent-surface="" className="flex w-10 shrink-0 flex-col items-center border-l border-border bg-secondary py-2">
        <Button type="button" size="icon-sm" variant="ghost" onClick={onToggle}
          data-testid="agent-panel-toggle" title="展开 Agent 面板" aria-label="展开 Agent 面板">
          <PanelRightOpen className="size-4" />
        </Button>
      </div>
    );
  }

  const current = conversationKey ? [{ key: conversationKey, name: conversationName }] : [];
  const scope = controller.composerScope(current);
  const view = snapshot.composing ? null : snapshot.view;
  const draft = view ? view.draft : snapshot.newDraft;
  const selectedAgent = snapshot.agents.find((agent) => agent.id === snapshot.draftSession.agentId);
  const draftConfigUnavailable = !view && controller.draftConfigUnavailable();
  const draftAgentOptionsLoading = !view && snapshot.draftAgentOptionsState === "loading";
  const draftOptionsLoading = !view && snapshot.draftModelOptions?.state === "loading";
  const hasPinnedDraftConfig = snapshot.draftSession.model !== null || snapshot.draftSession.effort !== null;
  const waitingForPinnedConfig = (draftAgentOptionsLoading && hasPinnedDraftConfig)
    || (draftOptionsLoading && snapshot.draftSession.effort !== null);
  const canSend = view ? view.phase !== "unavailable" && !view.configPending
    : Boolean(selectedAgent?.available) && !draftConfigUnavailable && !waitingForPinnedConfig;
  const running = Boolean(view?.busy || view?.sending);
  const error = view?.sendError ?? view?.configError ?? snapshot.createError ?? snapshot.agentsError;
  const shownSessions = allHistory
    ? snapshot.sessions
    : snapshot.sessions.filter((session) => session.conversationKey === conversationKey);

  const newConversation = () => {
    setHistoryOpen(false);
    controller.openComposer();
    requestAnimationFrame(() => input.current?.focus());
  };

  const exportableEntries = (view?.entries ?? [])
    .filter((entry): entry is typeof entry & { kind: "user" | "agent" } =>
      (entry.kind === "user" || entry.kind === "agent") && entry.text.trim().length > 0
    )
    .map((entry) => ({ role: entry.kind, text: entry.text }));
  const hasAgentSummary = exportableEntries.some((entry) => entry.role === "agent");
  const sessionTitle = snapshot.sessions.find((session) => session.id === view?.sessionId)?.title;
  const exportDefaultTitle = activePostTitle || sessionTitle || conversationName || "微博讨论";

  const handleAskAgentSummarize = () => {
    controller.updateDraft(
      "请把我们刚才的讨论整理成可直接沉淀到 Markdown 笔记库的结构化总结：包含「标题、核心观点、我的思考、可复用角度与标签」，直接输出 Markdown 正文供我预览确认。"
    );
    void controller.submitDraft({ postId: activePostId ?? null });
  };

  return (
    <aside data-testid="agent-panel" data-agent-surface="" data-agent-phase={view?.phase}
      className="flex h-full w-full min-w-0 flex-col overflow-hidden bg-background text-foreground">
      <header data-tauri-drag-region className="flex h-14 shrink-0 items-center gap-1.5 bg-card px-5 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <h1 className="mr-auto whitespace-nowrap text-base font-semibold">问 Agent</h1>
        <div className="flex items-center gap-0.5 text-muted-foreground">
          {hasAgentSummary && (
            <button
              type="button"
              disabled={running}
              onClick={() => setExportDialogOpen(true)}
              title="预览并确认写入本地 Markdown 笔记库（兼容 Obsidian）"
              aria-label="整理入库"
              data-testid="agent-export-obsidian"
              className="mr-1 inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-2xs font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-50"
            >
              <BookMarked className="size-3.5" />
              整理入库
            </button>
          )}
          <Button type="button" size="icon-xs" variant="ghost" onClick={() => {
            setHistoryOpen(!historyOpen);
            if (!historyOpen) void controller.refreshSessions();
          }} aria-label="Agent 历史" title="Agent 历史" aria-expanded={historyOpen}
            data-testid="agent-history-toggle">
            <History className="size-3.5" />
          </Button>
          <Button type="button" size="icon-xs" variant="ghost" onClick={newConversation}
            aria-label="新建 Agent 对话" title="新建 Agent 对话" data-testid="agent-new-session">
            <Plus className="size-3.5" />
          </Button>
          <AgentSettingsDialog agents={snapshot.agents} onChanged={() => void controller.refreshAgents(true)} />
          <Button type="button" size="icon-xs" variant="ghost" onClick={onToggle}
            aria-label="收起 Agent 面板" title="收起 Agent 面板" data-testid="agent-panel-toggle">
            <PanelRightClose className="size-3.5" />
          </Button>
        </div>
      </header>
      {historyOpen ? (
        <section className="min-h-0 flex-1 overflow-y-auto" data-testid="agent-history">
          <div className="flex flex-wrap items-center justify-between gap-1 px-3 py-2">
            <h2 className="text-xs font-semibold">历史对话</h2>
            <div className="flex items-center gap-1">
              <Button type="button" size="xs" variant={allHistory ? "ghost" : "secondary"}
                aria-pressed={!allHistory} onClick={() => setAllHistory(false)}>当前会话</Button>
              <Button type="button" size="xs" variant={allHistory ? "secondary" : "ghost"}
                aria-pressed={allHistory} onClick={() => setAllHistory(true)}>全部</Button>
            </div>
          </div>
          <AgentSessionList sessions={shownSessions} agents={snapshot.agents}
            loading={snapshot.sessionsLoading} error={snapshot.sessionsError} selectedId={snapshot.selectedId}
            onRetry={() => void controller.refreshSessions()} onDelete={(id) => void controller.deleteSession(id)}
            onSelect={(id) => {
              setHistoryOpen(false);
              controller.selectSession(id);
            }}
          />
        </section>
      ) : view ? (
        <>
          <AgentSessionStatus view={view} reconnect={controller.reconnect} />
          {view.phase === "unavailable" ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <p className="flex items-start gap-1.5 text-xs text-destructive" role="alert" data-testid="agent-disconnected">
                <AlertCircle className="size-3.5 shrink-0" /> {view.error ?? "无法加载这段对话"}
              </p>
              <Button type="button" variant="outline" size="xs" className="mt-2" onClick={newConversation}>
                新建对话
              </Button>
            </div>
          ) : (
            <AgentTranscript key={view.sessionId} entries={view.entries} busy={view.busy}
              replaying={view.replaying} replayProgress={view.replayProgress} onOpenMessage={onOpenMessage}
              emptyHint="开始提问，或打开历史对话。" />
          )}
        </>
      ) : (
        <EmptyAgentPanel scoped={scope.length > 0} creating={snapshot.creating} activePostTitle={activePostTitle} onPrompt={(prompt) => {
          controller.updateDraft(prompt);
          input.current?.focus();
          const insertion = prompt.indexOf("」");
          if (insertion >= 0) requestAnimationFrame(() => input.current?.setSelectionRange(insertion, insertion));
        }} />
      )}
      {view && <PermissionRequests requests={view.permissions} error={view.permissionError} onResolve={controller.resolvePermission} />}
      {!historyOpen && (
        <>
          {activePostId && activePostTitle && (
            <div className="flex shrink-0 items-center gap-1.5 px-3 pt-2">
              <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-accent px-2.5 py-1 text-3xs font-medium text-primary">
                <FileText className="size-3 shrink-0" />
                <span className="truncate">{activePostTitle}</span>
                {onClearActivePost && (
                  <button
                    type="button"
                    onClick={onClearActivePost}
                    aria-label="取消关联微博"
                    className="ml-0.5 rounded-full p-0.5 hover:bg-primary/15"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </span>
            </div>
          )}
          <AgentComposer
            draft={draft}
            inputRef={input}
            contacts={contacts}
            references={scope}
            onReferencesChange={controller.setDraftScope}
            canSend={canSend && !snapshot.creating}
            creating={snapshot.creating}
            running={running}
            sendError={draftConfigUnavailable ? "所选模型或推理强度已不可用。请重新选择或恢复默认。" :
              error ?? (!view && !snapshot.agentsLoading && !selectedAgent?.available ? selectedAgent?.reason ?? null : null)}
            onDraftChange={controller.updateDraft}
            onSend={() => void controller.submitDraft({ postId: activePostId ?? null })}
            onCancel={() => void controller.cancel()}
            externalAction={<AgentPromptDialog scope={scope} draft={draft} />}
            options={(
              <>
                <AgentOptions agents={snapshot.agents} view={view} draft={snapshot.draftSession}
                  draftOptions={controller.optionsForDraft()}
                  draftAgentOptionsLoading={draftAgentOptionsLoading}
                  draftOptionsLoading={draftOptionsLoading}
                  loading={snapshot.agentsLoading} locked={snapshot.creating || running}
                  onDraftChange={controller.updateDraftSession}
                  onSetConfig={(id, value) => void controller.setConfig(id, value)}
                  onRefreshModels={() => void controller.refreshAgents(true)} />
                {draftConfigUnavailable && (
                  <Button type="button" size="xs" variant="outline" disabled={snapshot.creating}
                    onClick={controller.resetDraftConfig} data-testid="agent-reset-draft-config">
                    恢复 Agent 默认
                  </Button>
                )}
              </>
            )}
          />
        </>
      )}
      <ExportObsidianDialog
        open={exportDialogOpen}
        defaultTitle={exportDefaultTitle}
        postId={activePostId ?? null}
        entries={exportableEntries}
        onClose={() => setExportDialogOpen(false)}
        onAskAgentSummarize={handleAskAgentSummarize}
        onExported={(notice) => onExportNotice?.(notice)}
      />
    </aside>
  );
}
