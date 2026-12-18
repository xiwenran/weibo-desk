import { randomUUID } from "node:crypto";
import { getBloggerPost } from "@/server/feed/store";
import {
  deleteAgentSession,
  getAgentSession,
  insertAgentSession,
  listAgentSessions,
  updateAgentSession,
} from "@/server/store";
import { InvalidParamsError } from "@/server/weibo/errors";
import { getServerSession } from "@/server/weibo/session";
import type {
  AcpConfigOption,
  AgentSessionEvent,
  AgentSessionRecord,
  AgentSessionResponse,
  CreateAgentSessionRequest,
  PromptRequest,
  ResolveAgentPermissionRequest,
  SetSessionConfigRequest,
} from "@/types/agent";
import type { ConversationKey } from "@/types/api";
import { getAdapterSpec, resolveAdapter, type AdapterSpec, type ResolvedAdapter } from "./adapters";
import { CODEX_MODEL_UNAVAILABLE } from "./codex-diagnostics";
import { currentSelectValue, findConfigOption, selectOffersValue, type ConfigOptionKind } from "./config";
import { composePrompt } from "./context";
import { ensureAgentWorkspace } from "./env";
import { invalidateAgentOptions, recordAgentModelOptions, recordAgentOptions } from "./probe";
import {
  AcpError,
  AgentUnavailableError,
  LoadFailedError,
  NeverPromptedError,
  SessionBusyError,
  SessionNotFoundError,
} from "./errors";
import {
  beginTurn,
  cancelTurn,
  closeAgentSession,
  createAgentSession,
  emitEvent,
  endTurn,
  getLiveProcess,
  initializeAgent,
  isCodexAdapter,
  loadAgentSession,
  markReady,
  pendingPermissionEvents,
  resolveInteractivePermission,
  retireProcess,
  sendPrompt,
  setConfigOption,
  spawnAgentProcess,
  toAcpError,
  waitForExit,
  type ManagedProcess,
  type ProcessHooks,
} from "./process";
import type { EventSink } from "./sse";
import {
  deleteTranscriptSnapshot,
  readTranscriptSnapshot,
  writeTranscriptSnapshot,
} from "./transcript-cache";

/**
 * Session orchestration: ties the process manager to the `agent_sessions` index and exposes
 * the operations the `/api/agent/*` routes need. Only sessions this app started are indexed;
 * transcripts stay with the agent and are replayed through `session/load` (ADR-0003 D7).
 */

const TITLE_LENGTH = 80;
const POST_TITLE_EXCERPT_LENGTH = 24;
const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff]/u;
/** Per-session user prompts keyed by turnId so persisted snapshots preserve user questions. */
const sessionTurnPrompts = new Map<string, Map<string, string>>();

function rememberTurnPrompt(sessionId: string, turnId: string, text: string): void {
  let map = sessionTurnPrompts.get(sessionId);
  if (!map) {
    map = new Map();
    sessionTurnPrompts.set(sessionId, map);
  }
  map.set(turnId, text);
}

function persistProcessSnapshot(managed: ManagedProcess): void {
  // Never overwrite a full on-disk transcript with a truncated tail after ring-buffer eviction.
  if (managed.droppedEvents > 0) return;
  const raw = managed.eventLog.toArray();
  if (raw.length === 0) return;
  const prompts = sessionTurnPrompts.get(managed.sessionId);
  const events: AgentSessionEvent[] = [];
  for (const event of raw) {
    if (event.type === "turn_start" && prompts?.has(event.turnId)) {
      const text = prompts.get(event.turnId)!;
      events.push({
        type: "update",
        sessionId: managed.sessionId,
        turnId: event.turnId,
        update: {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text },
        },
      });
    }
    events.push(event);
  }
  writeTranscriptSnapshot(managed.sessionId, events);
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function deriveTitle(text: string): string {
  const firstLine = text.split("\n").find((line) => line.trim().length > 0)?.trim() ?? "";
  return firstLine.length > TITLE_LENGTH ? `${firstLine.slice(0, TITLE_LENGTH - 1)}…` : firstLine;
}

function cleanPostExcerpt(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function shouldAcceptAgentTitle(currentTitle: string | null, incomingTitle: string): boolean {
  const next = incomingTitle.trim();
  if (!next) return false;
  if (currentTitle && CJK_PATTERN.test(currentTitle) && !CJK_PATTERN.test(next)) {
    return false;
  }
  return true;
}

export function formatPostSessionTitle(
  authorName: string,
  primaryText: string,
  retweetText?: string | null,
  fallbackPrompt?: string
): string {
  const author = authorName.trim();
  const primary = cleanPostExcerpt(primaryText);
  const isBareRepost =
    primary.length === 0 ||
    /^转发(?:微博)?[。.!！]*$/.test(primary) ||
    (primary.length < 6 && Boolean(retweetText && cleanPostExcerpt(retweetText).length > 0));
  const body = isBareRepost && retweetText ? cleanPostExcerpt(retweetText) : primary;
  const rawSnippet = body || (fallbackPrompt ? deriveTitle(fallbackPrompt) : "");
  const snippet =
    rawSnippet.length > POST_TITLE_EXCERPT_LENGTH
      ? `${rawSnippet.slice(0, POST_TITLE_EXCERPT_LENGTH - 1)}…`
      : rawSnippet;
  const combined = author && snippet ? `${author} · ${snippet}` : author || snippet || "微博讨论";
  return combined.length > TITLE_LENGTH ? `${combined.slice(0, TITLE_LENGTH - 1)}…` : combined;
}

function deriveSessionTitle(promptText: string, postId?: string | null): string {
  if (postId) {
    const session = getServerSession();
    const post = session ? getBloggerPost(session.accountId, postId) : null;
    if (post) {
      return formatPostSessionTitle(
        post.authorName,
        post.longText || post.textRaw,
        post.retweet ? post.retweet.longText || post.retweet.text : null,
        promptText
      );
    }
  }
  return deriveTitle(promptText);
}

const indexHooks: ProcessHooks = {
  onTitle(managed, title) {
    const existing = getAgentSession(managed.sessionId);
    if (!existing) return;
    const trimmed = title.trim();
    if (!shouldAcceptAgentTitle(existing.title, trimmed)) return;
    updateAgentSession(managed.sessionId, { title: trimmed, updatedAt: nowSeconds() });
  },
  onConfig(managed) {
    if (managed.state === "ready") recordCurrentConfig(managed);
  },
  onExited(managed) {
    sessionTurnPrompts.delete(managed.sessionId);
    // A session that never received a prompt has nothing to load later; drop it with the
    // process, whatever ended the process.
    const record = getAgentSession(managed.sessionId);
    if (record && record.promptCount === 0) {
      deleteAgentSession(record.id);
      deleteTranscriptSnapshot(record.id);
    }
  },
};

function recordCurrentConfig(managed: ManagedProcess): void {
  const record = getAgentSession(managed.sessionId);
  if (!record) return;
  const model = currentSelectValue(managed.configOptions, "model");
  const effort = currentSelectValue(managed.configOptions, "effort");
  if (model !== record.model || effort !== record.effort) {
    updateAgentSession(record.id, { model, effort, updatedAt: nowSeconds() });
  }
}

function requireSession(id: string): AgentSessionRecord {
  const record = getAgentSession(id);
  if (!record) {
    throw new SessionNotFoundError();
  }
  return record;
}

function requireAdapterSpec(agentId: string): AdapterSpec {
  const spec = getAdapterSpec(agentId);
  if (!spec) {
    throw new AgentUnavailableError("此会话使用的 ACP Agent 当前不可用。请安装对应的本地 ACP 程序，再重新打开会话。");
  }
  return spec;
}

function requireAdapter(agentId: string): ResolvedAdapter {
  return resolveAdapter(requireAdapterSpec(agentId));
}

async function selectOption(
  managed: ManagedProcess,
  kind: ConfigOptionKind,
  value: string
): Promise<void> {
  const option = findConfigOption(managed.configOptions, kind);
  if (!option || !selectOffersValue(option, value)) {
    throw new InvalidParamsError(`The requested ${kind} is not available for this Agent`);
  }
  await setConfigOption(managed, option.id, value);
}

async function restoreSessionConfig(managed: ManagedProcess, record: AgentSessionRecord): Promise<void> {
  // Selecting a model can change the set of allowed effort levels. Read the live choices
  // again before applying the second saved setting.
  for (const kind of ["model", "effort"] as const) {
    const saved = record[kind];
    const option = findConfigOption(managed.configOptions, kind);
    if (saved === null || !option || option.currentValue === saved || !selectOffersValue(option, saved)) {
      continue;
    }
    try {
      await setConfigOption(managed, option.id, saved);
    } catch (error: unknown) {
      // The catalog can change again while the request is in flight. A stale choice is not
      // a session load failure, but transport and process errors still need to be surfaced.
      if (!(error instanceof AcpError) || error.errorCode !== "INVALID_PARAMS") throw error;
    }
  }
}

async function awaitWritableProcess(managed: ManagedProcess): Promise<void> {
  if (managed.state !== "ready") requireAdapterSpec(managed.adapter.id);
  try {
    await managed.ready;
  } catch (error: unknown) {
    throw toAcpError(managed, error, "session setup");
  }
  // A live session can still replay its transcript or cancel a turn after removal.
  // Check the native profile again after any wait before allowing new work.
  requireAdapterSpec(managed.adapter.id);
}

/**
 * Returns the live process for a record, spawning and `session/load`ing it when needed. The
 * process object is registered synchronously so subscribers can attach before the load
 * replay starts; `ready` settles when the replay and mode setup are complete.
 */
export function acquireProcess(record: AgentSessionRecord): ManagedProcess {
  const existing = getLiveProcess(record.id);
  if (existing) {
    return existing;
  }
  if (record.promptCount === 0) {
    deleteAgentSession(record.id);
    throw new NeverPromptedError();
  }
  const adapter = requireAdapter(record.agentId);
  // Rewrites AGENTS.md when this server process has not done so yet; the session keeps its cwd.
  ensureAgentWorkspace();
  const managed = spawnAgentProcess({
    key: record.id,
    sessionId: record.id,
    adapter,
    cwd: record.cwd,
    hooks: indexHooks,
  });
  managed.ready = (async () => {
    try {
      await initializeAgent(managed);
      await loadAgentSession(managed, record.acpSessionId, record.cwd);
      await restoreSessionConfig(managed, record);
      const restoredModel = currentSelectValue(managed.configOptions, "model");
      if (restoredModel && managed.configOptions.length > 0) {
        recordAgentModelOptions(adapter, restoredModel, managed.configOptions);
      }
      markReady(managed);
      recordCurrentConfig(managed);
      persistProcessSnapshot(managed);
    } catch (error: unknown) {
      const failure = toAcpError(managed, error, "session.load");
      retireProcess(managed, "failed");
      throw failure instanceof NeverPromptedError ? failure : new LoadFailedError(failure.message);
    }
  })();
  // Mutations and subscribers await setup, but an unobserved rejection must not crash.
  managed.ready.catch(() => {});
  return managed;
}

export async function createSession(input: CreateAgentSessionRequest): Promise<AgentSessionResponse> {
  const adapter = requireAdapter(input.agentId);
  const workspace = ensureAgentWorkspace();
  const id = randomUUID();
  const managed = spawnAgentProcess({
    key: id,
    sessionId: id,
    adapter,
    cwd: workspace,
    hooks: indexHooks,
  });
  managed.ready = (async () => {
    await initializeAgent(managed);
    await createAgentSession(managed, workspace);
    recordAgentOptions(adapter, managed.configOptions);
    if (input.model !== undefined) {
      await selectOption(managed, "model", input.model);
      recordAgentModelOptions(adapter, input.model, managed.configOptions);
    }
    if (input.effort !== undefined) {
      await selectOption(managed, "effort", input.effort);
    }
  })();
  try {
    await managed.ready;
  } catch (error: unknown) {
    if (
      error instanceof InvalidParamsError ||
      (error instanceof AcpError && error.errorCode === "MODEL_UNAVAILABLE")
    ) {
      invalidateAgentOptions(input.agentId);
    }
    const failure = toAcpError(managed, error, "session.new");
    retireProcess(managed, "failed");
    await waitForExit(managed);
    throw failure;
  }

  const now = nowSeconds();
  const record: AgentSessionRecord = {
    id,
    agentId: input.agentId,
    acpSessionId: managed.acpSessionId ?? "",
    title: null,
    cwd: workspace,
    model: currentSelectValue(managed.configOptions, "model"),
    effort: currentSelectValue(managed.configOptions, "effort"),
    conversationKey: input.conversationKey ?? null,
    promptCount: 0,
    createdAt: now,
    updatedAt: now,
  };
  insertAgentSession(record);
  markReady(managed);
  return { ok: true, session: record, configOptions: managed.configOptions, busy: false };
}

export function listSessions(): AgentSessionRecord[] {
  return listAgentSessions();
}

export function getSessionDetail(id: string): AgentSessionResponse {
  const record = requireSession(id);
  const managed = getLiveProcess(id);
  return {
    ok: true,
    session: record,
    configOptions: managed && managed.state === "ready" ? managed.configOptions : null,
    busy: managed?.turn !== null && managed?.turn !== undefined,
  };
}

/**
 * Starts a turn and returns as soon as the agent accepted it; progress flows over SSE.
 * Context is injected on the first turn and whenever the caller binds a different
 * conversation than the one recorded on the session.
 */
export async function promptSession(id: string, input: PromptRequest): Promise<{ turnId: string }> {
  const managed = acquireProcess(requireSession(id));
  await awaitWritableProcess(managed);
  if (managed.turn) {
    throw new SessionBusyError();
  }
  const model = isCodexAdapter(managed) ? findConfigOption(managed.configOptions, "model") : null;
  if (model?.type === "select" && typeof model.currentValue === "string" &&
      !selectOffersValue(model, model.currentValue)) {
    throw new AcpError(CODEX_MODEL_UNAVAILABLE, 409, "MODEL_UNAVAILABLE");
  }
  // Re-read after the wait: a `session/load` can take minutes, and a `session_info_update` that
  // landed meanwhile has already written a title the derived one must not clobber.
  const record = requireSession(id);

  const effectiveKey: ConversationKey | null =
    input.conversationKeys !== undefined ? input.conversationKeys[0] ?? null :
      input.conversationKey === undefined ? record.conversationKey : input.conversationKey;
  const inject = effectiveKey !== record.conversationKey || (record.promptCount === 0 && effectiveKey !== null);
  const text = composePrompt(
    input.text,
    input.conversationKeys ?? (inject ? effectiveKey : undefined),
    input.postId ?? null
  );
  const turnId = randomUUID();

  beginTurn(managed, turnId);
  rememberTurnPrompt(id, turnId, input.text);
  updateAgentSession(id, {
    promptCount: record.promptCount + 1,
    conversationKey: effectiveKey,
    title: record.title ?? deriveSessionTitle(input.text, input.postId),
    updatedAt: nowSeconds(),
  });
  void runTurn(managed, turnId, text);
  return { turnId };
}

async function runTurn(managed: ManagedProcess, turnId: string, text: string): Promise<void> {
  try {
    const response = await sendPrompt(managed, text);
    endTurn(managed, turnId, response.stopReason, response.usage ?? null);
    persistProcessSnapshot(managed);
  } catch (error: unknown) {
    // A dead process reports itself through the exit path; anything else is a failed turn.
    if (managed.state === "exited" || managed.connectionClosed) {
      persistProcessSnapshot(managed);
      return;
    }
    const failure = toAcpError(managed, error, "session.prompt");
    emitEvent(managed, {
      type: "session_error",
      sessionId: managed.sessionId,
      turnId,
      code: failure.errorCode === "MODEL_UNAVAILABLE" ? failure.errorCode : "PROMPT_FAILED",
      message: failure.message,
    });
    endTurn(managed, turnId, "error", null);
    persistProcessSnapshot(managed);
  }
}

export async function cancelSession(id: string): Promise<void> {
  requireSession(id);
  const managed = getLiveProcess(id);
  if (!managed || !managed.turn) {
    return;
  }
  await cancelTurn(managed);
}

export function answerSessionPermission(id: string, input: ResolveAgentPermissionRequest): void {
  requireSession(id);
  const managed = getLiveProcess(id);
  if (!managed) throw new SessionNotFoundError("The Agent session is no longer running");
  resolveInteractivePermission(managed, input.requestId, input.optionId);
}

export async function setSessionConfig(
  id: string,
  input: SetSessionConfigRequest
): Promise<AcpConfigOption[]> {
  const record = requireSession(id);
  const managed = acquireProcess(record);
  await awaitWritableProcess(managed);
  const option = managed.configOptions.find((entry) => entry.id === input.configId);
  const allowed = option?.type === "boolean"
    ? typeof input.value === "boolean"
    : option && typeof input.value === "string" && selectOffersValue(option, input.value);
  if (!allowed) throw new InvalidParamsError("The Agent did not offer this configuration value");
  const options = await setConfigOption(managed, input.configId, input.value);
  const activeModel = currentSelectValue(options, "model");
  if (activeModel) {
    recordAgentModelOptions(managed.adapter, activeModel, options);
  }
  updateAgentSession(id, {
    model: activeModel,
    effort: currentSelectValue(options, "effort"),
    updatedAt: nowSeconds(),
  });
  return options;
}

export async function closeSession(id: string): Promise<void> {
  requireSession(id);
  const managed = getLiveProcess(id);
  if (managed) {
    // Other tabs watching this session would otherwise see a bare end of stream and could not
    // tell a deliberate delete from a dropped connection they should reconnect to.
    emitEvent(managed, {
      type: "session_error",
      sessionId: id,
      code: "SESSION_CLOSED",
      message: "The session was closed",
    });
    await closeAgentSession(managed);
    retireProcess(managed, "closed");
    await waitForExit(managed);
  }
  deleteAgentSession(id);
  sessionTurnPrompts.delete(id);
  deleteTranscriptSnapshot(id);
}

/**
 * Subscription protocol: `replay_start`, every logged event (or the `session/load` replay as
 * it arrives), `replay_end`, then live events until the process or the subscriber goes away.
 * When `preferSnapshot` is set and no live process is running, replays the persisted snapshot
 * immediately without cold-starting the adapter; sending a new prompt wakes it on demand.
 */
export async function runSubscription(
  id: string,
  sink: EventSink,
  options?: { preferSnapshot?: boolean }
): Promise<void> {
  const record = getAgentSession(id);
  if (!record) {
    sink.send({ type: "session_error", sessionId: id, code: "SESSION_NOT_FOUND", message: "Agent session not found" });
    sink.close();
    return;
  }
  const liveProcess = getLiveProcess(id);
  if (!liveProcess && record.promptCount === 0) {
    deleteAgentSession(id);
    deleteTranscriptSnapshot(id);
    sink.send({
      type: "session_error",
      sessionId: id,
      code: "NEVER_PROMPTED",
      message: "The session ended before its first prompt and cannot be resumed",
    });
    sink.close();
    return;
  }

  if (options?.preferSnapshot && !liveProcess) {
    const snapshot = readTranscriptSnapshot(id);
    if (snapshot && snapshot.length > 0) {
      sink.send({ type: "replay_start", sessionId: id });
      for (const event of snapshot) {
        if (sink.closed) return;
        sink.send(event);
      }
      if (!sink.closed) {
        sink.send({ type: "replay_end", sessionId: id });
        sink.send({
          type: "session_error",
          sessionId: id,
          code: "PROCESS_IDLE",
          message: "",
        });
        sink.close();
      }
      return;
    }
  }

  let managed: ManagedProcess;
  try {
    managed = acquireProcess(record);
  } catch (error: unknown) {
    const failure = error instanceof Error ? error : new Error(String(error));
    const code = error instanceof NeverPromptedError ? "NEVER_PROMPTED" : "LOAD_FAILED";
    sink.send({ type: "session_error", sessionId: id, code, message: failure.message });
    sink.close();
    return;
  }

  // Index into the process's logical event stream, dropped entries included: `eventLog` is a
  // bounded circular window over it, so a plain array index would stall once the log rolls.
  let cursor = 0;
  const shownPermissions = new Set<string>();
  const sendEvent = (event: AgentSessionEvent) => {
    if (event.type === "permission_request") {
      if (!managed.interactivePermissions.has(event.requestId) || shownPermissions.has(event.requestId)) return;
      shownPermissions.add(event.requestId);
    } else if (event.type === "permission_resolved") {
      if (!shownPermissions.delete(event.requestId)) return;
    }
    sink.send(event);
  };
  const reportTruncation = (end: number) => {
    if (cursor >= end || sink.closed) {
      return;
    }
    const missed = end - cursor;
    cursor = end;
    sink.send({
      type: "session_error",
      sessionId: id,
      code: "LOG_TRUNCATED",
      message: `The event log outgrew its buffer; ${missed} earlier events are missing from this transcript`,
    });
  };
  const flush = () => {
    reportTruncation(managed.droppedEvents);
    while (cursor - managed.droppedEvents < managed.eventLog.length && !sink.closed) {
      const event = managed.eventLog.at(cursor - managed.droppedEvents);
      if (!event) {
        break;
      }
      sendEvent(event);
      cursor += 1;
    }
  };
  const listener = {
    onEvent: (event: AgentSessionEvent, sequence: number, retained: boolean) => {
      // A subscriber that disconnected is dropped on the next event; the sink is already closed.
      if (sink.closed) {
        managed.listeners.delete(listener);
        return;
      }
      if (retained) {
        flush();
      } else {
        // An event larger than the whole replay byte budget cannot be retained. A live subscriber
        // still receives it exactly once; only a later reconnect sees LOG_TRUNCATED for this gap.
        reportTruncation(sequence);
        if (!sink.closed && cursor === sequence) {
          sendEvent(event);
          cursor += 1;
        }
      }
      if (sink.closed) {
        managed.listeners.delete(listener);
      }
    },
    onClose: () => sink.close(),
  };
  managed.listeners.add(listener);

  sink.send({ type: "replay_start", sessionId: id });
  flush();
  try {
    await managed.ready;
  } catch (error: unknown) {
    flush();
    const failure = toAcpError(managed, error, "session.load");
    sink.send({ type: "session_error", sessionId: id, code: failure.errorCode, message: failure.message });
    managed.listeners.delete(listener);
    sink.close();
    return;
  }
  flush();
  sink.send({ type: "replay_end", sessionId: id });
  // Pending permissions can outlive the bounded replay window. Only active requests
  // are re-sent, and the request id prevents duplicates in a subscriber that saw the log.
  for (const event of pendingPermissionEvents(managed)) {
    sendEvent(event);
  }
  if (sink.closed || managed.state !== "ready") {
    managed.listeners.delete(listener);
    if (managed.state !== "ready") {
      sink.close();
    }
  }
}
