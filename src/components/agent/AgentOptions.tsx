"use client";

import { useMemo, type ReactNode } from "react";
import { Gauge, RefreshCw, Settings2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Spinner } from "@/components/ui/spinner";
import type { AcpConfigOption, AgentDescriptor } from "@/types/agent";
import { agentModelOptions, type AgentDraftSession, type AgentSessionView } from "@/client/agent/controller";

const FOLLOW_AGENT = "__weibo_im_follow_agent";

function ConfigSelect({
  option,
  pending,
  value,
  defaultAllowed = false,
  label,
  icon,
  valueClassName = "max-w-32",
  onChange,
  testId,
}: {
  option: AcpConfigOption;
  pending: boolean;
  value: string | null;
  defaultAllowed?: boolean;
  label?: string;
  icon?: ReactNode;
  valueClassName?: string;
  onChange(value: string | null): void;
  testId?: string;
}) {
  const defaultChoiceName = useMemo(() => {
    if (typeof option.currentValue !== "string") return null;
    const match = option.options?.find((choice) => choice.value === option.currentValue);
    return match?.name ?? option.currentValue;
  }, [option.currentValue, option.options]);

  const items = useMemo(() => {
    const labels = Object.fromEntries((option.options ?? []).map(({ value, group, name }) => [
      value,
      group ? `${group} · ${name}` : name,
    ]));
    if (defaultAllowed) labels[FOLLOW_AGENT] = defaultChoiceName ?? "默认";
    if (value && !Object.hasOwn(labels, value)) labels[value] = `${value}（当前不可用）`;
    return labels;
  }, [defaultAllowed, defaultChoiceName, option.options, value]);

  const hasCurrentChoice = option.options?.some((choice) => choice.value === value);
  const isFollowingDefault = defaultAllowed && value === null;
  const triggerTitle = label
    ? `${label}：${isFollowingDefault ? `默认${defaultChoiceName ? `（${defaultChoiceName}）` : ""}` : (value ? items[value] : option.name)}`
    : option.name;

  return (
    <Select
      size="sm"
      items={items}
      value={value ?? (defaultAllowed ? FOLLOW_AGENT : null)}
      disabled={pending}
      onValueChange={(next) => {
        if (typeof next === "string") onChange(next === FOLLOW_AGENT ? null : next);
      }}
    >
      <SelectTrigger
        data-testid={testId}
        title={triggerTitle}
        aria-label={label ?? option.name}
        className={`h-6 w-auto max-w-full min-w-0 gap-1 rounded-md border-transparent px-1.5 text-3xs transition-colors [&_svg:not([class*='size-'])]:size-3 ${
          isFollowingDefault
            ? "bg-transparent text-muted-foreground hover:bg-secondary/75 hover:text-foreground"
            : "bg-secondary/55 font-medium text-foreground hover:bg-secondary/90"
        }`}
      >
        {icon}
        <SelectValue placeholder={option.name} className={valueClassName} />
      </SelectTrigger>
      <SelectContent className="min-w-36">
        {defaultAllowed && (
          <SelectItem value={FOLLOW_AGENT} className="text-2xs">
            {defaultChoiceName ? `跟随默认 · ${defaultChoiceName}` : "跟随默认"}
          </SelectItem>
        )}
        {value && !hasCurrentChoice && <SelectItem value={value} disabled className="text-2xs">{items[value]}</SelectItem>}
        {option.options?.map((choice) => (
          <SelectItem key={choice.value} value={choice.value} className="text-2xs">{items[choice.value]}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

interface AgentOptionsProps {
  agents: AgentDescriptor[];
  view: AgentSessionView | null;
  draft: AgentDraftSession;
  draftOptions: AcpConfigOption[] | null;
  draftAgentOptionsLoading?: boolean;
  draftOptionsLoading: boolean;
  loading: boolean;
  locked: boolean;
  onDraftChange(patch: Partial<AgentDraftSession>): void;
  onSetConfig(id: string, value: string | boolean): void;
  onRefreshModels?: () => void;
}

export function AgentOptions({
  agents, view, draft, draftOptions, draftAgentOptionsLoading = false, draftOptionsLoading, loading, locked, onDraftChange, onSetConfig, onRefreshModels,
}: AgentOptionsProps) {
  const options = view ? view.configOptions : draftOptions;
  const { model, effort } = agentModelOptions(options);
  const other = view ? options?.filter((option) => option !== model && option !== effort) : [];
  const activeAgentId = view?.record?.agentId;
  const activeAgentName = agents.find((agent) => agent.id === activeAgentId)?.name ?? activeAgentId ?? "ACP";
  const selectValue = (option: AcpConfigOption) => typeof option.currentValue === "string" ? option.currentValue : null;
  const setChoice = (option: AcpConfigOption, value: string | null) => {
    if (value !== null) onSetConfig(option.id, value);
  };

  return (
    <>
      {view ? (
        <span className="inline-flex h-6 max-w-36 items-center truncate rounded-md bg-secondary/60 px-2 text-3xs font-medium text-muted-foreground">
          {activeAgentName}
        </span>
      ) : (
        <Select
          size="sm"
          items={Object.fromEntries(agents.map((agent) => [agent.id, agent.name]))}
          value={draft.agentId}
          disabled={locked || !agents.length}
          onValueChange={(next) => {
            const agent = agents.find((item) => item.id === next);
            if (agent?.available) onDraftChange({ agentId: agent.id });
          }}
        >
          <SelectTrigger
            className="h-6 w-auto max-w-36 min-w-0 gap-1 rounded-md border-transparent bg-secondary/80 px-1.5 text-3xs font-medium text-foreground hover:bg-secondary [&_svg:not([class*='size-'])]:size-3"
            aria-label="选择 Agent"
            data-testid="agent-select"
          >
            <SelectValue placeholder={loading ? "正在检查 Agent" : agents.length ? "选择 Agent" : "未安装 ACP Agent"} />
          </SelectTrigger>
          <SelectContent className="min-w-36">
            {agents.map((agent) => (
              <SelectItem key={agent.id} value={agent.id} disabled={!agent.available} data-testid={`agent-choice-${agent.id}`} className="text-2xs">
                <span>{agent.name}</span>
                {!agent.available && <small className="ml-1 text-muted-foreground">{agent.reasonCode === "AUTH_REQUIRED" ? "需要登录" : agent.reason ?? "不可用"}</small>}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
      {!view && draftAgentOptionsLoading && !model && !effort && (
        <span role="status" className="inline-flex h-6 items-center gap-1 px-1.5 text-3xs text-muted-foreground" data-testid="agent-draft-agent-options-loading">
          <Spinner className="size-3" /> 读取模型中
        </span>
      )}
      {model && (
        <ConfigSelect
          option={model}
          pending={locked || Boolean(view?.configPending)}
          value={view ? selectValue(model) : draft.model}
          defaultAllowed={!view}
          label="模型"
          icon={<Sparkles className="size-3 shrink-0 text-muted-foreground/80" aria-hidden />}
          valueClassName="max-w-32"
          onChange={(value) => view ? setChoice(model, value) : onDraftChange({ model: value, effort: null })}
          testId={view ? "agent-model-select" : "agent-draft-model-select"}
        />
      )}
      {!view && draftOptionsLoading && (
        <span role="status" className="inline-flex h-6 items-center gap-1 px-1.5 text-3xs text-muted-foreground" data-testid="agent-draft-options-loading">
          <Spinner className="size-3" /> 读取思考档
        </span>
      )}
      {effort && effort.options?.length ? (
        <ConfigSelect
          option={effort}
          pending={locked || Boolean(view?.configPending)}
          value={view ? selectValue(effort) : draft.effort}
          defaultAllowed={!view}
          label="推理强度"
          icon={<Gauge className="size-3 shrink-0 text-muted-foreground/80" aria-hidden />}
          valueClassName="max-w-20"
          onChange={(value) => view ? setChoice(effort, value) : onDraftChange({ effort: value })}
          testId={view ? "agent-effort-select" : "agent-draft-effort-select"}
        />
      ) : null}
      {!view && onRefreshModels && agents.length > 0 && !loading && !draftAgentOptionsLoading && (
        <button
          type="button"
          disabled={locked || draftOptionsLoading}
          onClick={onRefreshModels}
          title="重新读取 Agent 与最新模型列表"
          aria-label="刷新模型列表"
          data-testid="agent-refresh-models"
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground/75 transition-colors hover:bg-secondary/80 hover:text-foreground disabled:opacity-40"
        >
          <RefreshCw className="size-3" aria-hidden />
        </button>
      )}
      {view && other && other.length > 0 && (
        <Dialog>
          <DialogTrigger render={<Button type="button" size="xs" variant="ghost" className="h-6 px-1.5 text-3xs text-muted-foreground" />}>
            <Settings2 className="size-3" aria-hidden /> 设置
          </DialogTrigger>
          <DialogContent className="max-h-[85dvh] overflow-auto">
            <DialogHeader>
              <DialogTitle>会话设置</DialogTitle>
              <DialogDescription className="text-sm">调整当前会话的运行方式。选项由 {activeAgentName} 提供。</DialogDescription>
            </DialogHeader>
            {other.map((option) => (
              <div key={option.id} className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{option.category === "mode" ? "执行模式" : option.name}</p>
                  {option.description && <p className="text-xs text-muted-foreground">{option.description}</p>}
                </div>
                {option.type === "boolean" ? (
                  <Switch
                    aria-label={option.name}
                    checked={option.currentValue === true}
                    disabled={locked || Boolean(view.configPending)}
                    onCheckedChange={(value) => onSetConfig(option.id, value)}
                  />
                ) : (
                  <ConfigSelect
                    option={option}
                    pending={locked || Boolean(view.configPending)}
                    value={selectValue(option)}
                    onChange={(value) => setChoice(option, value)}
                  />
                )}
              </div>
            ))}
          </DialogContent>
        </Dialog>
      )}
      {view?.configPending && (
        <span role="status" className="inline-flex h-6 items-center gap-1 px-1.5 text-3xs text-muted-foreground">
          <Spinner className="size-3" /> 应用中
        </span>
      )}
    </>
  );
}
