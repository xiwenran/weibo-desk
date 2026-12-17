"use client";

import React, { useEffect, useMemo, useState } from "react";
import { BookMarked, FolderOpen, Sparkles, X } from "lucide-react";
import type { ExportDiscussionEntry } from "@/server/feed/types";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { exportDiscussionToInbox, fetchObsidianTargets, updateNotesReadPolicy, updateNotesRoot } from "./api";

interface ExportObsidianDialogProps {
  open: boolean;
  defaultTitle: string;
  postId: string | null;
  entries: ExportDiscussionEntry[];
  onClose: () => void;
  onAskAgentSummarize: () => void;
  onExported: (result: { ok: boolean; message: string }) => void;
}

function pickInitialTargetDir(
  targets: Array<{ label: string; relativeDir: string }>,
  lastTargetDir: string
): { targetDir: string; customDir: string } {
  if (lastTargetDir) {
    if (targets.some((item) => item.relativeDir === lastTargetDir)) {
      return { targetDir: lastTargetDir, customDir: "" };
    }
    return { targetDir: "__custom__", customDir: lastTargetDir };
  }
  const inboxOption = targets.find((item) => /^(?:收件箱|inbox)$/i.test(item.relativeDir.split("/").pop() ?? ""));
  if (inboxOption) {
    return { targetDir: inboxOption.relativeDir, customDir: "" };
  }
  return { targetDir: "", customDir: "" };
}

export function ExportObsidianDialog({
  open,
  defaultTitle,
  postId,
  entries,
  onClose,
  onAskAgentSummarize,
  onExported,
}: ExportObsidianDialogProps) {
  const [title, setTitle] = useState(defaultTitle);
  const [notesRoot, setNotesRoot] = useState("");
  const [displayRoot, setDisplayRoot] = useState("~/Documents/WeiboDeskNotes");
  const [editingRoot, setEditingRoot] = useState(false);
  const [rootDraft, setRootDraft] = useState("");
  const [savingRoot, setSavingRoot] = useState(false);
  const [agentReadEnabled, setAgentReadEnabled] = useState(true);
  const [excludedDirsDraft, setExcludedDirsDraft] = useState("");
  const [savingReadPolicy, setSavingReadPolicy] = useState(false);
  const [targets, setTargets] = useState<Array<{ label: string; relativeDir: string }>>([
    { label: "笔记库根目录（直接保存）", relativeDir: "" },
  ]);
  const [targetDir, setTargetDir] = useState("");
  const [customDir, setCustomDir] = useState("");
  const [mode, setMode] = useState<"latest_agent" | "full_transcript">("latest_agent");
  const [includeOriginal, setIncludeOriginal] = useState(true);
  const [markdownBody, setMarkdownBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const latestAgentReply = useMemo(() => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      if (entries[i].role === "agent") return entries[i].text;
    }
    return "";
  }, [entries]);

  const fullTranscript = useMemo(() => {
    return entries
      .map((entry) => `${entry.role === "user" ? "### 我" : "### Agent"}\n\n${entry.text}`)
      .join("\n\n");
  }, [entries]);

  useEffect(() => {
    if (!open) return;
    setTitle(defaultTitle);
    setError(null);
    setEditingRoot(false);
    const nextMode = latestAgentReply ? "latest_agent" : "full_transcript";
    setMode(nextMode);
    setMarkdownBody(nextMode === "latest_agent" ? latestAgentReply : fullTranscript);
    void fetchObsidianTargets()
      .then((res) => {
        setNotesRoot(res.notesRoot);
        setDisplayRoot(res.displayRoot);
        setRootDraft(res.displayRoot);
        setAgentReadEnabled(res.agentReadEnabled !== false);
        setExcludedDirsDraft((res.readExcludedDirs ?? []).join(", "));
        const nextTargets =
          res.targets.length > 0
            ? res.targets
            : [{ label: "笔记库根目录（直接保存）", relativeDir: "" }];
        setTargets(nextTargets);
        const picked = pickInitialTargetDir(nextTargets, res.lastTargetDir);
        setTargetDir(picked.targetDir);
        setCustomDir(picked.customDir);
      })
      .catch(() => {
        // Keep fallback target list.
      });
  }, [open, defaultTitle, latestAgentReply, fullTranscript]);

  if (!open) return null;

  const switchMode = (next: "latest_agent" | "full_transcript") => {
    setMode(next);
    setMarkdownBody(next === "latest_agent" ? latestAgentReply : fullTranscript);
  };

  const handleApplyRoot = async () => {
    const trimmed = rootDraft.trim();
    if (!trimmed || savingRoot) return;
    setSavingRoot(true);
    setError(null);
    try {
      const res = await updateNotesRoot(trimmed);
      setNotesRoot(res.notesRoot);
      setDisplayRoot(res.displayRoot);
      setRootDraft(res.displayRoot);
      setAgentReadEnabled(res.agentReadEnabled !== false);
      setExcludedDirsDraft((res.readExcludedDirs ?? []).join(", "));
      const nextTargets =
        res.targets.length > 0
          ? res.targets
          : [{ label: "笔记库根目录（直接保存）", relativeDir: "" }];
      setTargets(nextTargets);
      const picked = pickInitialTargetDir(nextTargets, res.lastTargetDir);
      setTargetDir(picked.targetDir);
      setCustomDir(picked.customDir);
      setEditingRoot(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存笔记库目录失败");
    } finally {
      setSavingRoot(false);
    }
  };

  const handleToggleAgentRead = async (nextEnabled: boolean) => {
    if (savingReadPolicy) return;
    setSavingReadPolicy(true);
    setError(null);
    try {
      const res = await updateNotesReadPolicy({ agentReadEnabled: nextEnabled });
      setAgentReadEnabled(res.agentReadEnabled !== false);
      setExcludedDirsDraft((res.readExcludedDirs ?? []).join(", "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存只读权限设置失败");
    } finally {
      setSavingReadPolicy(false);
    }
  };

  const handleSaveExcludedDirs = async () => {
    if (savingReadPolicy) return;
    setSavingReadPolicy(true);
    setError(null);
    try {
      const dirs = excludedDirsDraft
        .split(/[\n,，]+/)
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      const res = await updateNotesReadPolicy({ readExcludedDirs: dirs });
      setAgentReadEnabled(res.agentReadEnabled !== false);
      setExcludedDirsDraft((res.readExcludedDirs ?? []).join(", "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存排除目录失败");
    } finally {
      setSavingReadPolicy(false);
    }
  };

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const resolvedTarget = targetDir === "__custom__" ? customDir.trim() : targetDir;
      const result = await exportDiscussionToInbox({
        title: title.trim() || defaultTitle,
        postId,
        notesRoot: notesRoot || undefined,
        targetDir: resolvedTarget,
        includeOriginal,
        customMarkdown: markdownBody.trim(),
        entries,
      });
      onExported({ ok: true, message: `已确认写入 ${result.displayPath}` });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "写入失败，请检查目标目录");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="确认写入笔记库"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-background shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between bg-card px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookMarked className="size-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">归档预览与确认</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          <div className="rounded-xl bg-card p-4 shadow-[0_1px_3px_rgba(15,23,42,0.035)] space-y-3">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-2xs font-medium text-secondary-foreground">
                  <FolderOpen className="size-3.5 text-muted-foreground" />
                  笔记库根目录（兼容 Obsidian / 本地 Markdown）
                </span>
                {!editingRoot && (
                  <button
                    type="button"
                    onClick={() => {
                      setRootDraft(displayRoot);
                      setEditingRoot(true);
                    }}
                    className="text-2xs font-medium text-primary hover:underline"
                  >
                    更改目录
                  </button>
                )}
              </div>

              {editingRoot ? (
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={rootDraft}
                    onChange={(e) => setRootDraft(e.target.value)}
                    placeholder="~/Obsidian 或 ~/Documents/MyNotes"
                    className="h-8 flex-1 rounded-lg bg-muted px-2.5 font-mono text-2xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                  />
                  <Button
                    type="button"
                    size="sm"
                    disabled={savingRoot || !rootDraft.trim()}
                    onClick={() => void handleApplyRoot()}
                  >
                    {savingRoot ? <Spinner className="size-3" /> : "应用"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={savingRoot}
                    onClick={() => setEditingRoot(false)}
                  >
                    取消
                  </Button>
                </div>
              ) : (
                <div className="truncate rounded-lg bg-muted/70 px-2.5 py-1.5 font-mono text-2xs text-foreground">
                  {displayRoot}
                </div>
              )}

              <div className="space-y-2 pt-1">
                <label className="inline-flex cursor-pointer items-center gap-2 text-2xs text-secondary-foreground">
                  <input
                    type="checkbox"
                    checked={agentReadEnabled}
                    disabled={savingReadPolicy}
                    onChange={(e) => void handleToggleAgentRead(e.target.checked)}
                    className="accent-primary"
                  />
                  允许侧栏 Agent 只读检索此笔记库（通过 weibo-im notes，禁止写文件）
                </label>

                {agentReadEnabled && (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={excludedDirsDraft}
                      onChange={(e) => setExcludedDirsDraft(e.target.value)}
                      placeholder="排除只读的子目录（可选，逗号分隔，如：私密, 财务）"
                      aria-label="排除只读的子目录"
                      className="h-8 flex-1 rounded-lg bg-muted px-2.5 text-2xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={savingReadPolicy}
                      onClick={() => void handleSaveExcludedDirs()}
                    >
                      {savingReadPolicy ? <Spinner className="size-3" /> : "保存排除"}
                    </Button>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-2xs font-medium text-secondary-foreground">笔记标题</span>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-8 w-full rounded-lg bg-muted px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-2xs font-medium text-secondary-foreground">目标子目录</span>
                <select
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="h-8 w-full rounded-lg bg-muted px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                >
                  {targets.map((item) => (
                    <option key={item.relativeDir || "__root__"} value={item.relativeDir}>
                      {item.label}
                    </option>
                  ))}
                  <option value="__custom__">自定义相对路径…</option>
                </select>
              </label>
            </div>

            {targetDir === "__custom__" && (
              <label className="block space-y-1">
                <span className="text-2xs font-medium text-secondary-foreground">
                  自定义子目录（相对 {displayRoot}/，留空则保存到根目录）
                </span>
                <input
                  type="text"
                  value={customDir}
                  onChange={(e) => setCustomDir(e.target.value)}
                  placeholder="Inbox 或 Reading/Weibo"
                  className="h-8 w-full rounded-lg bg-muted px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                />
              </label>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => switchMode("latest_agent")}
                  disabled={!latestAgentReply}
                  className={`rounded-lg px-2.5 py-1 text-2xs transition-colors ${
                    mode === "latest_agent"
                      ? "bg-accent font-medium text-primary"
                      : "bg-muted text-secondary-foreground hover:bg-surface-hover"
                  }`}
                >
                  最新整理结论
                </button>
                <button
                  type="button"
                  onClick={() => switchMode("full_transcript")}
                  className={`rounded-lg px-2.5 py-1 text-2xs transition-colors ${
                    mode === "full_transcript"
                      ? "bg-accent font-medium text-primary"
                      : "bg-muted text-secondary-foreground hover:bg-surface-hover"
                  }`}
                >
                  完整讨论记录
                </button>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-2xs text-secondary-foreground">
                <input
                  type="checkbox"
                  checked={includeOriginal}
                  onChange={(e) => setIncludeOriginal(e.target.checked)}
                  className="accent-primary"
                />
                附带原微博摘录与链接
              </label>
            </div>
          </div>

          <div className="rounded-xl bg-card p-4 shadow-[0_1px_3px_rgba(15,23,42,0.035)] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-2xs font-medium text-secondary-foreground">将要写入的正文预览（可微调）</span>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onAskAgentSummarize();
                }}
                className="inline-flex items-center gap-1 text-2xs font-medium text-primary hover:underline"
              >
                <Sparkles className="size-3" /> 先让 Agent 重整总结
              </button>
            </div>
            <textarea
              value={markdownBody}
              onChange={(e) => setMarkdownBody(e.target.value)}
              rows={11}
              className="w-full resize-y rounded-lg bg-muted p-3 font-mono text-2xs leading-relaxed text-foreground outline-none focus:ring-2 focus:ring-primary/35"
            />
          </div>

          {error && (
            <p role="alert" className="text-2xs text-destructive">
              {error}
            </p>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 bg-card px-5 py-3">
          <Button type="button" size="sm" variant="secondary" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={saving || (!markdownBody.trim() && !includeOriginal)}
            onClick={() => void handleConfirm()}
          >
            {saving ? <Spinner className="mr-1.5 size-3.5" /> : null}
            确认写入
          </Button>
        </footer>
      </div>
    </div>
  );
}
