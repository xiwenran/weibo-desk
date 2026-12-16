"use client";

import React, { useEffect, useMemo, useState } from "react";
import { BookMarked, Sparkles, X } from "lucide-react";
import type { ExportDiscussionEntry } from "@/server/feed/types";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { exportDiscussionToInbox, fetchObsidianTargets } from "./api";

interface ExportObsidianDialogProps {
  open: boolean;
  defaultTitle: string;
  postId: string | null;
  entries: ExportDiscussionEntry[];
  onClose: () => void;
  onAskAgentSummarize: () => void;
  onExported: (result: { ok: boolean; message: string }) => void;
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
  const [targets, setTargets] = useState<Array<{ label: string; relativeDir: string }>>([
    { label: "收件箱（待后续沉淀）", relativeDir: "收件箱" },
  ]);
  const [targetDir, setTargetDir] = useState("收件箱");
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
    const nextMode = latestAgentReply ? "latest_agent" : "full_transcript";
    setMode(nextMode);
    setMarkdownBody(nextMode === "latest_agent" ? latestAgentReply : fullTranscript);
    void fetchObsidianTargets()
      .then((res) => {
        if (res.targets.length > 0) setTargets(res.targets);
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

  const handleConfirm = async () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    try {
      const resolvedTarget = targetDir === "__custom__" ? customDir.trim() : targetDir;
      const result = await exportDiscussionToInbox({
        title: title.trim() || defaultTitle,
        postId,
        targetDir: resolvedTarget || "收件箱",
        includeOriginal,
        customMarkdown: markdownBody.trim(),
        entries,
      });
      onExported({ ok: true, message: `已确认写入 ~/Obsidian/${result.relativePath}` });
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
        aria-label="确认写入 Obsidian"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-background shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="flex shrink-0 items-center justify-between bg-card px-5 py-3.5">
          <div className="flex items-center gap-2">
            <BookMarked className="size-4 text-primary" />
            <h2 className="text-base font-semibold text-foreground">入库预览与确认</h2>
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
                <span className="text-2xs font-medium text-secondary-foreground">目标位置（~/Obsidian/）</span>
                <select
                  value={targetDir}
                  onChange={(e) => setTargetDir(e.target.value)}
                  className="h-8 w-full rounded-lg bg-muted px-2.5 text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35"
                >
                  {targets.map((item) => (
                    <option key={item.relativeDir} value={item.relativeDir}>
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
                  自定义目录（相对 ~/Obsidian/，如 PersonalWiki/项目/我的项目）
                </span>
                <input
                  type="text"
                  value={customDir}
                  onChange={(e) => setCustomDir(e.target.value)}
                  placeholder="PersonalWiki/想法库"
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
                <Sparkles className="size-3" /> 先让 Agent 按规则重整总结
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
