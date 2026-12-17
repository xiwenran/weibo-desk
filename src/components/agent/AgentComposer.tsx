"use client";

import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { getContactConversationKey } from "@/domain/im/conversation";
import type { WeiboContact } from "@/types/im";
import type { ConversationReference } from "@/types/agent";
import { AlertCircle, ArrowUp, MessagesSquare, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

interface AgentComposerProps {
  draft: string;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  contacts: WeiboContact[];
  references: ConversationReference[];
  onReferencesChange: (value: ConversationReference[]) => void;
  canSend: boolean;
  creating: boolean;
  running: boolean;
  sendError: string | null;
  options: ReactNode;
  externalAction: ReactNode;
  onDraftChange: (draft: string) => void;
  onSend: () => void;
  onCancel: () => void;
}

export function AgentComposer({
  draft,
  inputRef,
  contacts,
  references,
  onReferencesChange,
  canSend,
  creating,
  running,
  sendError,
  options,
  externalAction,
  onDraftChange,
  onSend,
  onCancel,
}: AgentComposerProps) {
  const [mention, setMention] = useState<{ start: number; end: number; query: string } | null>(null);
  const [highlight, setHighlight] = useState(0);
  const listId = useId();
  const matches = mention ? contacts.filter(contact => {
    if (contact.user.type !== 2 || references.some(ref => ref.key === getContactConversationKey(contact))) return false;
    const value = [contact.user.name, contact.user.screen_name, contact.user.id].join(" ").toLowerCase();
    return value.includes(mention.query.toLowerCase());
  }) : [];

  function findMention(input: HTMLTextAreaElement) {
    const end = input.selectionStart;
    const match = input.value.slice(0, end).match(/\$([^\s$]*)$/u);
    setMention(match && input.selectionEnd === end ? { start: end - match[0].length, end, query: match[1] } : null);
    setHighlight(0);
  }

  function addContact(contact: WeiboContact) {
    if (!mention) return;
    const key = getContactConversationKey(contact);
    onDraftChange(draft.slice(0, mention.start) + draft.slice(mention.end));
    onReferencesChange([...references, { key, name: contact.user.name || contact.user.screen_name || null }]);
    const caret = mention.start;
    setMention(null);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.setSelectionRange(caret, caret);
    });
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (mention && ["ArrowDown", "ArrowUp", "Enter", "Escape"].includes(event.key)) {
      event.preventDefault();
      if (event.key === "Escape") setMention(null);
      else if (event.key === "Enter") {
        if (matches[highlight]) addContact(matches[highlight]);
        else setMention(null);
      } else if (matches.length) {
        const index = (highlight + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length;
        setHighlight(index);
        document.getElementById(`${listId}-${index}`)?.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (canSend && !running && draft.trim()) onSend();
  };

  return (
    <footer className="shrink-0 bg-background px-3.5 pt-1 pb-3.5">
      {sendError && (
        <p
          role="alert"
          data-testid="agent-send-error"
          className="mb-2 flex items-start gap-1.5 rounded-xl bg-destructive/10 px-3 py-2 text-2xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-words">{sendError}</span>
        </p>
      )}
      <div className="relative rounded-2xl bg-card p-1.5 shadow-[0_2px_10px_rgba(15,23,42,0.055)] ring-1 ring-black/[0.04] focus-within:ring-2 focus-within:ring-primary/35">
        {mention && (
          <div id={listId} role="listbox" aria-label="添加群聊" className="absolute inset-x-0 bottom-full z-20 mb-1.5 max-h-48 overflow-y-auto rounded-xl bg-popover p-1.5 shadow-lg ring-1 ring-black/[0.06]">
            {matches.map((contact, index) => (
              <button key={getContactConversationKey(contact)} type="button" role="option" id={`${listId}-${index}`}
                aria-selected={highlight === index} onMouseDown={event => event.preventDefault()}
                onClick={() => addContact(contact)} className="block w-full truncate rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-accent aria-selected:bg-accent">
                {contact.user.name || contact.user.screen_name || contact.user.id}
              </button>
            ))}
            {!matches.length && <p role="status" className="px-2.5 py-1.5 text-2xs text-muted-foreground">没有匹配的其他群聊</p>}
          </div>
        )}
        <div data-testid="agent-scope" className="flex flex-wrap gap-1 px-2 empty:hidden [&:not(:empty)]:pt-1.5">
          {references.map(ref => (
            <button key={ref.key} type="button" disabled={creating} title={`移除 ${ref.name ?? ref.key}`}
              aria-label={`移除 ${ref.name ?? ref.key}`} onClick={() => onReferencesChange(references.filter(item => item.key !== ref.key))}
              className="inline-flex max-w-full items-center gap-1 rounded-full bg-accent px-2.5 py-0.5 text-3xs font-medium text-primary hover:bg-primary/15">
              <MessagesSquare className="size-3 shrink-0" /><span className="truncate">{ref.name ?? ref.key}</span><X className="size-3 shrink-0" />
            </button>
          ))}
        </div>
        <textarea
          ref={inputRef}
          rows={2}
          value={draft}
          readOnly={creating}
          aria-label="向 Agent 提问"
          data-testid="agent-composer-input"
          placeholder="输入你的想法，或输入 $ 引用群聊…"
          aria-controls={mention ? listId : undefined}
          aria-activedescendant={mention && matches[highlight] ? `${listId}-${highlight}` : undefined}
          onBlur={() => setMention(null)}
          onClick={event => findMention(event.currentTarget)}
          onChange={(event) => { onDraftChange(event.target.value); findMention(event.currentTarget); }}
          onKeyUp={event => {
            if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) findMention(event.currentTarget);
          }}
          onKeyDown={handleKeyDown}
          className="block max-h-36 min-h-[60px] w-full resize-none bg-transparent px-2.5 pt-2 pb-1 text-xs leading-relaxed text-foreground outline-none placeholder:text-muted-foreground"
        />
        <div className="flex items-end justify-between gap-1.5 border-t border-border/45 px-1.5 pt-1.5 pb-0.5">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-0.5 gap-y-1">
            {options}
            <span className="sr-only">{externalAction}</span>
          </div>
          {creating ? (
            <span role="status" className="flex shrink-0 items-center gap-1 text-2xs text-muted-foreground">
              <Spinner className="size-3" /> 连接中
            </span>
          ) : running ? (
            <Button key="stop" type="button" size="icon-sm" variant="destructive" onClick={onCancel}
              data-testid="agent-stop" title="停止当前回合" aria-label="停止当前回合" className="size-7 rounded-full">
              <Square className="size-3 fill-current" />
            </Button>
          ) : (
            <Button key="send" type="button" size="icon-sm" onClick={onSend}
              disabled={!canSend || !draft.trim()} data-testid="agent-send" title="发送" aria-label="发送"
              className="size-7 rounded-full">
              <ArrowUp className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </footer>
  );
}
