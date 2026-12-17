import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AgentController, agentModelOptions } from "@/client/agent/controller";
import * as transport from "@/client/agent/transport";
import type {
  AcpConfigOption,
  AgentDescriptor,
  AgentSessionEvent,
  AgentSessionRecord,
  AgentSessionResponse,
} from "@/types/agent";

/**
 * The controller is exercised through the transport seam, the same way the IM controller is
 * (`tests/controller.test.ts`): no DOM, no real `EventSource`, and every stream is a handle
 * the test drives by hand.
 */

interface FakeStream {
  sessionId: string;
  handlers: transport.AgentStreamHandlers;
  handle: transport.AgentStream;
  closed: boolean;
}

let streams: FakeStream[] = [];
let controller: AgentController;

const AGENTS: AgentDescriptor[] = [
  { id: "claude", name: "Claude Code", adapterVersion: "0.0.0-fake", agentVersion: "0.1.0", available: true, reason: null, probedAt: 1 },
  { id: "codex", name: "Codex", adapterVersion: "0.0.0-fake", agentVersion: "0.1.0", available: false, reason: "未登录", probedAt: 1 },
];

function record(id: string, overrides: Partial<AgentSessionRecord> = {}): AgentSessionRecord {
  return {
    id,
    agentId: "claude",
    acpSessionId: `acp-${id}`,
    title: `会话 ${id}`,
    cwd: "/tmp/agent",
    model: "fast-1",
    effort: "medium",
    conversationKey: null,
    promptCount: 1,
    createdAt: 1,
    updatedAt: 2,
    ...overrides,
  };
}

function deferred<Result>() {
  let resolve!: (result: Result) => void;
  const promise = new Promise<Result>((settleWith) => {
    resolve = settleWith;
  });
  return { promise, resolve };
}

function streamFor(sessionId: string): FakeStream {
  const found = [...streams].reverse().find((stream) => stream.sessionId === sessionId && !stream.closed);
  if (!found) {
    throw new Error(`no open stream for ${sessionId}; have ${streams.map((s) => `${s.sessionId}:${String(s.closed)}`).join(",")}`);
  }
  return found;
}

function emit(sessionId: string, ...events: AgentSessionEvent[]): void {
  const stream = streamFor(sessionId);
  for (const event of events) {
    stream.handlers.onEvent(event);
  }
}

function chunk(sessionId: string, text: string, turnId: string | null = "turn-1"): AgentSessionEvent {
  return {
    type: "update",
    sessionId,
    turnId,
    update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
  };
}

/** A user message as `session/load` replays it: outside any turn, so it carries no turn id. */
function loadedPrompt(sessionId: string, text: string): AgentSessionEvent {
  return {
    type: "update",
    sessionId,
    turnId: null,
    update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } },
  };
}

function replay(sessionId: string, ...events: AgentSessionEvent[]): void {
  emit(sessionId, { type: "replay_start", sessionId }, ...events, { type: "replay_end", sessionId });
}

/** What the panel renders: log-derived entries and local echoes in one list. */
function shown(): [string, string][] {
  return (controller.getSnapshot().view?.entries ?? []).map((entry) => [entry.kind, entry.text]);
}

/** Lets the controller's own promise chains settle without waiting on wall-clock time. */
async function settle(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

beforeEach(async () => {
  vi.useFakeTimers();
  streams = [];
  vi.spyOn(transport, "fetchAgents").mockResolvedValue(AGENTS);
  vi.spyOn(transport, "fetchDraftAgentOptions").mockResolvedValue([]);
  vi.spyOn(transport, "fetchSessions").mockResolvedValue([record("s1"), record("s2")]);
  vi.spyOn(transport, "fetchSessionDetail").mockImplementation(async (sessionId) => ({
    ok: true,
    session: record(sessionId),
    configOptions: [
      { id: "model", name: "Model", category: "model", type: "select", currentValue: "fast-1", options: [{ value: "fast-1", name: "Fast 1" }, { value: "smart-1", name: "Smart 1" }] },
    ],
    busy: false,
  }));
  vi.spyOn(transport, "sendPrompt").mockResolvedValue({ ok: true, turnId: "turn-1" });
  vi.spyOn(transport, "cancelTurn").mockResolvedValue(undefined);
  vi.spyOn(transport, "deleteSession").mockResolvedValue(undefined);
  vi.spyOn(transport, "openSessionStream").mockImplementation((sessionId, handlers) => {
    const entry: FakeStream = {
      sessionId,
      handlers,
      closed: false,
      handle: {
        close() {
          entry.closed = true;
        },
        get closed() {
          return entry.closed;
        },
      },
    };
    streams.push(entry);
    return entry.handle;
  });

  controller = new AgentController({ conversationKey: "group:101" });
  controller.start();
  await settle();
});

afterEach(() => {
  controller.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("agent sidebar controller", () => {
  it("loads agents and the session index on start", () => {
    const snapshot = controller.getSnapshot();
    expect(snapshot.agents.map((agent) => agent.id)).toEqual(["claude", "codex"]);
    expect(snapshot.sessions.map((session) => session.id)).toEqual(["s1", "s2"]);
    // The unavailable agent must not become the default choice.
    expect(snapshot.draftSession.agentId).toBe("claude");
  });

  it("renders the transcript only between replay_start and replay_end", async () => {
    controller.selectSession("s1");
    await settle();
    expect(controller.getSnapshot().view?.phase).toBe("connecting");

    emit("s1", { type: "replay_start", sessionId: "s1" });
    expect(controller.getSnapshot().view).toMatchObject({ phase: "replaying", replaying: true, entries: [] });

    emit("s1", chunk("s1", "历史回答"));
    // Still buffered: the panel keeps showing what it had until the replay is complete.
    expect(controller.getSnapshot().view?.entries).toEqual([]);

    emit("s1", { type: "replay_end", sessionId: "s1" });
    await settle();
    expect(controller.getSnapshot().view).toMatchObject({ phase: "live", replaying: false });
    expect(controller.getSnapshot().view?.entries.map((entry) => entry.text)).toEqual(["历史回答"]);
  });

  it("rebuilds instead of appending when a reconnect replays the log again", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1", chunk("s1", "第一次"));
    await settle();

    // The browser reconnected: the server replays the whole event log from the start.
    replay("s1", chunk("s1", "第一次"), chunk("s1", "，续写"));
    await settle();
    expect(controller.getSnapshot().view?.entries.map((entry) => entry.text)).toEqual(["第一次，续写"]);
  });

  it("coalesces live chunks into one publication without dropping or reordering events", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    emit("s1", chunk("s1", "one"), chunk("s1", " two"), chunk("s1", " three"));

    // Reduction is synchronous, but the view retains its stable entry reference until the
    // bounded paint window publishes the complete burst.
    const beforePaint = controller.getSnapshot().view?.entries;
    expect(beforePaint).toEqual([]);
    expect(listener).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(16);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().view?.entries).not.toBe(beforePaint);
    expect(shown()).toEqual([["agent", "one two three"]]);
    unsubscribe();
  });

  it("flushes queued chunks immediately when a turn terminates", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    const listener = vi.fn();
    const unsubscribe = controller.subscribe(listener);

    emit(
      "s1",
      { type: "turn_start", sessionId: "s1", turnId: "turn-1" },
      chunk("s1", "complete answer"),
      { type: "turn_end", sessionId: "s1", turnId: "turn-1", stopReason: "end_turn", usage: null }
    );

    expect(listener).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().view?.busy).toBe(false);
    expect(shown()).toEqual([["agent", "complete answer"]]);
    unsubscribe();
  });

  it("flushes queued chunks and the error entry immediately on a session error", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    emit("s1", chunk("s1", "partial"));
    expect(shown()).toEqual([]);
    emit("s1", {
      type: "session_error",
      sessionId: "s1",
      code: "PROMPT_FAILED",
      message: "prompt failed",
    });

    expect(shown()).toEqual([
      ["agent", "partial"],
      ["error", "prompt failed"],
    ]);
  });

  it("closes the stream on PROCESS_IDLE so the browser cannot respawn the adapter", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    const stream = streamFor("s1");

    stream.handlers.onEvent({
      type: "session_error",
      sessionId: "s1",
      code: "PROCESS_IDLE",
      message: "The agent process was recycled after ten minutes without a prompt",
    });
    expect(stream.closed).toBe(true);
    expect(controller.getSnapshot().view).toMatchObject({ phase: "recycled", busy: false });
  });

  it("resubscribes before prompting a session whose process was recycled", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    emit("s1", { type: "session_error", sessionId: "s1", code: "PROCESS_IDLE", message: "recycled" });
    const openedBefore = streams.length;

    controller.updateDraft("再看一次");
    await controller.send();
    await settle();
    expect(streams.length).toBe(openedBefore + 1);
    expect(transport.sendPrompt).toHaveBeenCalledWith(
      "s1",
      { text: "再看一次", conversationKeys: ["group:101"] },
      expect.anything()
    );
  });

  it("marks a session unavailable and keeps the new-session entry after LOAD_FAILED", async () => {
    controller.selectSession("s1");
    await settle();
    const stream = streamFor("s1");
    stream.handlers.onEvent({ type: "replay_start", sessionId: "s1" });
    stream.handlers.onEvent({
      type: "session_error",
      sessionId: "s1",
      code: "LOAD_FAILED",
      message: "session.load failed: Unknown session",
    });
    await settle();
    expect(stream.closed).toBe(true);
    expect(controller.getSnapshot().view).toMatchObject({
      phase: "unavailable",
      errorCode: "LOAD_FAILED",
    });
    // The partial replay is committed so the failure is visible in the log too.
    expect(controller.getSnapshot().view?.entries.map((entry) => entry.code)).toEqual(["LOAD_FAILED"]);
  });

  it("drops events that arrive from a session the user already left", async () => {
    controller.selectSession("s1");
    await settle();
    const stale = streamFor("s1");
    replay("s1", chunk("s1", "旧会话内容"));
    await settle();
    // Leave one live frame queued to prove selection invalidation cancels delayed publication.
    emit("s1", chunk("s1", "不会串到新会话"));

    controller.selectSession("s2");
    await settle();
    expect(stale.closed).toBe(true);
    expect(controller.getSnapshot().view?.entries).toEqual([]);

    // A frame that was already in flight when the stream closed must not reach the new view.
    stale.handlers.onEvent(chunk("s1", "迟到的内容"));
    replay("s2", chunk("s2", "新会话内容"));
    await settle();
    expect(controller.getSnapshot().view?.entries.map((entry) => entry.text)).toEqual(["新会话内容"]);
  });

  it("ignores a late session detail answer for a session that is no longer selected", async () => {
    const late = deferred<AgentSessionResponse>();
    vi.mocked(transport.fetchSessionDetail).mockImplementationOnce(() => late.promise);
    controller.selectSession("s1");
    await settle();
    controller.selectSession("s2");
    await settle();
    late.resolve({ ok: true, session: record("s1", { title: "过期标题" }), configOptions: null, busy: false });
    await settle();
    expect(controller.getSnapshot().view?.record?.title).not.toBe("过期标题");
  });

  it("tracks the running turn and stops it through the cancel route", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    controller.updateDraft("[hang]");
    await controller.send();
    await settle();
    expect(controller.getSnapshot().view?.draft).toBe("");

    emit("s1", { type: "turn_start", sessionId: "s1", turnId: "turn-1" }, chunk("s1", "echo: [hang]"));
    await vi.advanceTimersByTimeAsync(16);
    expect(controller.getSnapshot().view?.busy).toBe(true);

    await controller.cancel();
    await settle();
    expect(transport.cancelTurn).toHaveBeenCalledWith("s1", expect.anything());

    emit("s1", { type: "turn_end", sessionId: "s1", turnId: "turn-1", stopReason: "cancelled", usage: null });
    expect(controller.getSnapshot().view?.busy).toBe(false);
    expect(controller.getSnapshot().view?.entries.map((entry) => [entry.kind, entry.text])).toEqual([
      ["user", "[hang]"],
      ["agent", "echo: [hang]"],
      ["notice", "已停止本回合"],
    ]);
  });

  it("keeps the prompt the user just sent when the replay that follows omits it", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    controller.updateDraft("刚敲下的问题");
    await controller.send();
    await settle();
    expect(shown()).toEqual([["user", "刚敲下的问题"]]);

    // The prompt respawned the adapter, so the subscription replays the whole log — which
    // carries the answer but never a `user_message_chunk` for what was just typed.
    replay(
      "s1",
      { type: "turn_start", sessionId: "s1", turnId: "turn-1" },
      chunk("s1", "echo: 刚敲下的问题")
    );
    await settle();
    expect(shown()).toEqual([
      ["user", "刚敲下的问题"],
      ["agent", "echo: 刚敲下的问题"],
    ]);
  });

  it("shows the user's own message again after leaving the session and coming back", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    controller.updateDraft("会话甲的提问");
    await controller.send();
    await settle();
    emit(
      "s1",
      { type: "turn_start", sessionId: "s1", turnId: "turn-1" },
      chunk("s1", "echo: 会话甲的提问"),
      { type: "turn_end", sessionId: "s1", turnId: "turn-1", stopReason: "end_turn", usage: null }
    );
    await settle();

    controller.selectSession("s2");
    await settle();
    replay("s2");
    await settle();
    expect(shown()).toEqual([]);

    controller.selectSession("s1");
    await settle();
    replay(
      "s1",
      { type: "turn_start", sessionId: "s1", turnId: "turn-1" },
      chunk("s1", "echo: 会话甲的提问"),
      { type: "turn_end", sessionId: "s1", turnId: "turn-1", stopReason: "end_turn", usage: null }
    );
    await settle();
    expect(shown()).toEqual([
      ["user", "会话甲的提问"],
      ["agent", "echo: 会话甲的提问"],
    ]);
  });

  it("does not echo a prompt twice once session/load replays it back", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    controller.updateDraft("落盘的提问");
    await controller.send();
    await settle();

    // A dead process is reloaded through `session/load`, whose replay does carry the user's
    // own messages; the local echo has to step aside for it.
    replay("s1", loadedPrompt("s1", "落盘的提问"), chunk("s1", "echo: 落盘的提问", null));
    await settle();
    expect(shown()).toEqual([
      ["user", "落盘的提问"],
      ["agent", "echo: 落盘的提问"],
    ]);
  });

  it("takes the server's busy flag while the stream is not delivering events", async () => {
    vi.mocked(transport.fetchSessionDetail).mockResolvedValueOnce({
      ok: true,
      session: record("s1"),
      configOptions: null,
      busy: true,
    });
    controller.selectSession("s1");
    await settle();
    // Nothing has been replayed yet, so the running turn is only knowable from the record.
    expect(controller.getSnapshot().view?.busy).toBe(true);

    replay("s1");
    await settle();
    expect(controller.getSnapshot().view?.busy).toBe(false);
  });

  it("unlocks the composer when the stream dies mid-turn and never comes back", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    emit("s1", { type: "turn_start", sessionId: "s1", turnId: "turn-1" });
    await vi.advanceTimersByTimeAsync(16);
    expect(controller.getSnapshot().view?.busy).toBe(true);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      streamFor("s1").handlers.onError();
      await vi.advanceTimersByTimeAsync(10000);
    }
    streamFor("s1").handlers.onError();
    await settle();
    // The turn ended somewhere the panel could not see it; the server settles the question.
    expect(controller.getSnapshot().view).toMatchObject({ phase: "disconnected", busy: false });
  });

  it("does not let a late createSession steal the selection or abort its prompt", async () => {
    const late = deferred<AgentSessionResponse>();
    vi.spyOn(transport, "createSession").mockImplementation(() => late.promise);
    const prompt = deferred<{ ok: true; turnId: string }>();
    vi.mocked(transport.sendPrompt).mockImplementationOnce(() => prompt.promise);

    controller.openComposer();
    controller.updateDraftSession({ agentId: "claude" });
    const creating = controller.createSession();
    // `initialize` is slow, so the user opens another session and prompts it meanwhile.
    controller.selectSession("s2");
    await settle();
    replay("s2");
    await settle();
    controller.updateDraft("发给 s2 的提问");
    const sending = controller.send();
    await settle();

    late.resolve({ ok: true, session: record("s3"), configOptions: null, busy: false });
    await creating;
    await settle();
    prompt.resolve({ ok: true, turnId: "turn-9" });
    await sending;
    await settle();

    expect(controller.getSnapshot().selectedId).toBe("s2");
    // The created session is still real and reachable from the list.
    expect(controller.getSnapshot().sessions.map((session) => session.id)).toContain("s3");
    expect(controller.getSnapshot().view?.sendError).toBeNull();
    expect(shown()).toEqual([["user", "发给 s2 的提问"]]);
  });

  it("keeps the first-turn scope while creating an adapter, even after the IM chat changes", async () => {
    const late = deferred<AgentSessionResponse>();
    vi.spyOn(transport, "createSession").mockImplementation(() => late.promise);
    controller.updateDraft("Read the initial conversation");
    const submitting = controller.submitDraft();

    controller.configure({ conversationKey: "dm:202", conversationName: "Other chat" });
    controller.setDraftScope([{ key: "dm:202", name: "Other chat" }]);
    expect(controller.composerScope()[0]?.key).toBe("group:101");
    late.resolve({
      ok: true,
      session: record("s3", { conversationKey: "group:101" }),
      configOptions: null,
      busy: false,
    });
    await submitting;

    expect(transport.createSession).toHaveBeenCalledWith(
      expect.objectContaining({ conversationKey: "group:101" }),
      expect.anything()
    );
    expect(transport.sendPrompt).toHaveBeenCalledWith(
      "s3",
      { text: "Read the initial conversation", conversationKeys: ["group:101"] },
      expect.anything()
    );
  });

  it("keeps the draft and recovers via Agent defaults if a pinned option disappears", async () => {
    const model: AcpConfigOption = {
      id: "model", name: "Model", category: "model", type: "select",
      currentValue: "first", options: [{ value: "first", name: "First" }],
    };
    vi.mocked(transport.fetchAgents).mockResolvedValueOnce([{ ...AGENTS[0], configOptions: [model] }]);
    await controller.refreshAgents(true);
    controller.updateDraftSession({ model: "first" });
    controller.updateDraft("Keep this question");
    expect(controller.draftConfigUnavailable()).toBe(false);

    vi.mocked(transport.fetchAgents).mockResolvedValueOnce([{ ...AGENTS[0], configOptions: [] }]);
    await controller.refreshAgents(true);
    const create = vi.spyOn(transport, "createSession").mockResolvedValue({
      ok: true, session: record("s3"), configOptions: [], busy: false,
    });
    expect(controller.draftConfigUnavailable()).toBe(true);
    await controller.submitDraft();
    expect(create).not.toHaveBeenCalled();
    expect(controller.getSnapshot().newDraft).toBe("Keep this question");

    controller.resetDraftConfig();
    expect(controller.draftConfigUnavailable()).toBe(false);
    await controller.submitDraft();
    expect(create).toHaveBeenCalledWith(
      { agentId: "claude", model: undefined, effort: undefined, conversationKey: "group:101" },
      expect.anything()
    );
  });

  it("uses the active model's advertised effort choices and ignores a stale draft lookup", async () => {
    const model: AcpConfigOption = {
      id: "model", name: "Model", category: "model", type: "select", currentValue: "initial",
      options: ["initial", "alpha", "beta"].map((value) => ({ value, name: value })),
    };
    const effort = (value: string): AcpConfigOption => ({
      id: "reasoning_effort", name: "Effort", category: "thought_level", type: "select", currentValue: value,
      options: [{ value, name: value }],
    });
    vi.mocked(transport.fetchAgents).mockResolvedValueOnce([{ ...AGENTS[0], configOptions: [model, effort("low")] }]);
    await controller.refreshAgents(true);
    controller.updateDraftSession({ effort: "low" });
    const late = deferred<AcpConfigOption[]>();
    const current = deferred<AcpConfigOption[]>();
    const lookup = vi.spyOn(transport, "fetchDraftModelOptions").mockImplementationOnce(() => late.promise)
      .mockImplementationOnce(() => current.promise);

    controller.updateDraftSession({ model: "alpha" });
    expect(controller.getSnapshot().draftSession.effort).toBeNull();
    expect(agentModelOptions(controller.optionsForDraft()).effort).toBeUndefined();
    controller.updateDraftSession({ model: "beta" });
    expect(lookup.mock.calls[0][2]?.signal?.aborted).toBe(true);
    current.resolve([model, effort("xhigh")]);
    await settle();
    expect(agentModelOptions(controller.optionsForDraft()).effort?.currentValue).toBe("xhigh");

    late.resolve([model, effort("medium")]);
    await settle();
    expect(agentModelOptions(controller.optionsForDraft()).effort?.currentValue).toBe("xhigh");
  });

  it("prevents another configuration change or prompt while a live model change is pending", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    const config = deferred<AcpConfigOption[]>();
    const change = vi.spyOn(transport, "setSessionConfig").mockImplementation(() => config.promise);
    const save = controller.setConfig("model", "smart-1");
    controller.updateDraft("Wait for the new model");
    await controller.send();
    await controller.setConfig("model", "fast-1");
    expect(change).toHaveBeenCalledTimes(1);
    expect(transport.sendPrompt).not.toHaveBeenCalled();

    config.resolve([]);
    await save;
    await controller.send();
    expect(transport.sendPrompt).toHaveBeenCalledTimes(1);
  });

  it("reports ACP model failure separately and restores the initial question for retry", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    controller.updateDraft("Retry this question with a different model");
    await controller.send();

    controller.configure({ conversationKey: "dm:202", conversationName: "Other chat" });
    emit("s1",
      { type: "turn_start", sessionId: "s1", turnId: "turn-1" },
      { type: "session_notice", sessionId: "s1", turnId: "turn-1", code: "CATALOG_WARNING", message: "Catalog warning" },
      { type: "session_error", sessionId: "s1", turnId: "turn-1", code: "MODEL_UNAVAILABLE", message: "Change model and retry" },
      { type: "turn_end", sessionId: "s1", turnId: "turn-1", stopReason: "error", usage: null }
    );
    expect(shown()).toEqual([
      ["user", "Retry this question with a different model"],
      ["notice", "Catalog warning"],
      ["error", "Change model and retry"],
    ]);
    expect(controller.getSnapshot().view).toMatchObject({ draft: "Retry this question with a different model", busy: false });
    expect(controller.composerScope()[0]?.key).toBe("group:101");
  });

  it("exposes pending permission requests and removes them after the response", async () => {
    const respond = vi.spyOn(transport, "respondToPermission").mockResolvedValue(undefined);
    controller.selectSession("s1");
    const permission: AgentSessionEvent = {
      type: "permission_request",
      sessionId: "s1",
      requestId: "permission-1",
      title: "Read messages",
      options: [{ id: "once", label: "Allow once", kind: "allow_once" }],
    };
    replay("s1", permission);
    expect(controller.getSnapshot().view?.permissions).toEqual([permission]);

    await controller.resolvePermission("permission-1", "once");
    expect(respond).toHaveBeenCalledWith("s1", { requestId: "permission-1", optionId: "once" });
    expect(controller.getSnapshot().view?.permissions).toEqual([]);

    emit("s1", permission, { type: "permission_resolved", sessionId: "s1", requestId: "permission-1" });
    expect(controller.getSnapshot().view?.permissions).toEqual([]);
  });

  it("gives the prompt text back when the server answers 409 SESSION_BUSY", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    vi.mocked(transport.sendPrompt).mockRejectedValueOnce(
      new transport.AgentTransportError("A prompt turn is already running for this session", 409, "SESSION_BUSY")
    );
    controller.updateDraft("second prompt");
    await controller.send();
    await settle();
    expect(controller.getSnapshot().view).toMatchObject({
      draft: "second prompt",
      sendError: "A prompt turn is already running for this session",
    });
    // A prompt the server refused never happened, so its echo must be gone as well.
    expect(controller.getSnapshot().view?.entries).toEqual([]);
  });

  it("reconnects with a backoff and gives up after the bounded attempts", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      streamFor("s1").handlers.onError();
      expect(controller.getSnapshot().view?.phase).toBe("reconnecting");
      await vi.advanceTimersByTimeAsync(10000);
    }
    const openedStreams = streams.length;
    streamFor("s1").handlers.onError();
    await vi.advanceTimersByTimeAsync(10000);
    expect(controller.getSnapshot().view).toMatchObject({ phase: "disconnected", errorCode: "STREAM_CLOSED" });
    expect(streams.length).toBe(openedStreams);
  });

  it("takes a failing stream over instead of leaving the browser to retry it", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();
    const opened = streams.length;
    const stream = streamFor("s1");

    // The browser would have retried this one on its own, which `GET /events` answers by
    // respawning a recycled adapter without either budget below ever seeing it.
    stream.handlers.onError();
    expect(stream.closed).toBe(true);
    expect(controller.getSnapshot().view?.phase).toBe("reconnecting");

    await vi.advanceTimersByTimeAsync(10000);
    expect(streams.length).toBe(opened + 1);
  });

  it("counts stream opens inside a moving window, not for the whole selection", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    // Fourteen unrelated hiccups spread over a working day: each one connects successfully
    // before the next failure, so the breaker must never see them as one storm.
    for (let attempt = 0; attempt < 14; attempt += 1) {
      streamFor("s1").handlers.onOpen();
      streamFor("s1").handlers.onError();
      await vi.advanceTimersByTimeAsync(3600_000);
    }
    expect(controller.getSnapshot().view?.phase).toBe("connecting");
    expect(controller.getSnapshot().view?.errorCode).toBeNull();
  });

  it("trips the breaker when the stream keeps dying inside one window", async () => {
    controller.selectSession("s1");
    await settle();
    replay("s1");
    await settle();

    for (let attempt = 0; attempt < 12; attempt += 1) {
      streamFor("s1").handlers.onOpen();
      streamFor("s1").handlers.onError();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(controller.getSnapshot().view).toMatchObject({
      phase: "disconnected",
      errorCode: "STREAM_UNSTABLE",
      busy: false,
    });
  });

  it("creates a session with the panel's conversation binding and selects it", async () => {
    vi.spyOn(transport, "createSession").mockResolvedValue({
      ok: true,
      session: record("s3", { title: null, promptCount: 0 }),
      configOptions: [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "fast-2", options: [{ value: "fast-2", name: "Fast 2" }] },
      ],
      busy: false,
    });
    controller.openComposer();
    controller.updateDraftSession({ agentId: "claude", model: "fast-2", effort: "high" });
    await controller.createSession();
    await settle();

    expect(transport.createSession).toHaveBeenCalledWith(
      { agentId: "claude", model: "fast-2", effort: "high", conversationKey: "group:101" },
      expect.anything()
    );
    expect(controller.getSnapshot().selectedId).toBe("s3");
    expect(controller.getSnapshot().composing).toBe(false);
    // The options seen once are what the next new-session form offers.
    expect(controller.optionsForAgent("claude")?.map((option) => option.id)).toEqual(["model"]);
  });

  it("switching the agent in the draft clears the model and effort of the previous one", () => {
    controller.updateDraftSession({ agentId: "claude", model: "fast-2", effort: "high" });
    controller.updateDraftSession({ agentId: "codex" });
    expect(controller.getSnapshot().draftSession).toEqual({ agentId: "codex", model: null, effort: null });
  });

  it("drops the selection when the server no longer lists the session", async () => {
    controller.selectSession("s1");
    await settle();
    vi.mocked(transport.fetchSessions).mockResolvedValueOnce([record("s2")]);
    await controller.refreshSessions();
    await settle();
    expect(controller.getSnapshot().selectedId).toBeNull();
    expect(controller.getSnapshot().view).toBeNull();
  });

  it("probes default options on demand for a detected Agent, aborts stale lookups, and does not block sending", async () => {
    const detectedA: AgentDescriptor = {
      id: "custom-detected-a", name: "Agent A", source: "detected",
      adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
    };
    const detectedB: AgentDescriptor = {
      id: "custom-detected-b", name: "Agent B", source: "detected",
      adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
    };
    const modelB: AcpConfigOption = {
      id: "model", name: "Model", category: "model", type: "select",
      currentValue: "b-1", options: [{ value: "b-1", name: "B1" }],
    };
    const first = deferred<AcpConfigOption[]>();
    const second = deferred<AcpConfigOption[]>();
    const lookup = vi.spyOn(transport, "fetchDraftAgentOptions");
    lookup.mockClear();
    lookup
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise);
    vi.mocked(transport.fetchAgents).mockResolvedValueOnce([detectedA, detectedB]);

    await controller.refreshAgents(true);
    expect(lookup).toHaveBeenCalledWith("custom-detected-a", expect.anything());
    expect(controller.getSnapshot().draftAgentOptionsState).toBe("loading");
    expect(controller.getSnapshot().draftModelOptions).toBeNull();

    controller.updateDraftSession({ agentId: "custom-detected-b" });
    expect(lookup.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(lookup).toHaveBeenCalledWith("custom-detected-b", expect.anything());
    expect(controller.getSnapshot().draftAgentOptionsState).toBe("loading");

    // Stale first response must be ignored.
    first.resolve([{ id: "model", name: "Model", category: "model", type: "select", currentValue: "a-1", options: [{ value: "a-1", name: "A1" }] }]);
    await settle();
    expect(controller.optionsForAgent("custom-detected-a")).toBeNull();

    second.resolve([modelB]);
    await settle();
    expect(controller.getSnapshot().draftAgentOptionsState).toBe("ready");
    expect(controller.optionsForDraft()).toEqual([modelB]);

    // Switching back to Agent A starts a fresh probe, but sending immediately aborts it and proceeds.
    const third = deferred<AcpConfigOption[]>();
    lookup.mockImplementationOnce(() => third.promise);
    const create = vi.spyOn(transport, "createSession").mockResolvedValueOnce({
      ok: true,
      session: record("s9", { agentId: "custom-detected-a", promptCount: 0 }),
      configOptions: [],
      busy: false,
    });
    controller.updateDraftSession({ agentId: "custom-detected-a" });
    expect(controller.getSnapshot().draftAgentOptionsState).toBe("loading");
    controller.updateDraft("立即按默认配置发消息");
    await controller.submitDraft();
    expect(lookup.mock.calls[2][1]?.signal?.aborted).toBe(true);
    expect(create).toHaveBeenCalledWith(
      { agentId: "custom-detected-a", model: undefined, effort: undefined, conversationKey: "group:101" },
      expect.anything()
    );
  });

  it("remembers the last selected Agent, model, and effort per Agent across restarts and validates after probing", async () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() { return store.size; },
    } as Storage;
    vi.stubGlobal("window", { localStorage: fakeStorage });
    try {
      const agentA: AgentDescriptor = {
        id: "custom-detected-a", name: "Agent A", source: "detected",
        adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
      };
      const agentB: AgentDescriptor = {
        id: "custom-detected-b", name: "Agent B", source: "detected",
        adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
      };
      const optionsB: AcpConfigOption[] = [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "b-1", options: [{ value: "b-1", name: "B1" }, { value: "b-2", name: "B2" }] },
        { id: "thought_level", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
      ];
      vi.mocked(transport.fetchAgents).mockResolvedValue([agentA, agentB]);
      vi.mocked(transport.fetchDraftAgentOptions).mockResolvedValue(optionsB);
      vi.spyOn(transport, "fetchDraftModelOptions").mockResolvedValue(optionsB);

      await controller.refreshAgents(true);
      controller.updateDraftSession({ agentId: "custom-detected-b" });
      await settle();
      controller.updateDraftSession({ model: "b-2", effort: "low" });
      controller.updateDraftSession({ agentId: "custom-detected-a" });
      controller.updateDraftSession({ agentId: "custom-detected-b" });
      expect(controller.getSnapshot().draftSession).toEqual({
        agentId: "custom-detected-b",
        model: "b-2",
        effort: "low",
      });

      // Simulate restarting the app with a fresh controller while the probe is still pending.
      controller.stop();
      const pendingProbe = deferred<AcpConfigOption[]>();
      vi.mocked(transport.fetchDraftAgentOptions).mockImplementationOnce(() => pendingProbe.promise);
      const restarted = new AgentController({ conversationKey: "group:101", conversationName: "河湾读书群" });
      restarted.start();
      await settle();

      expect(restarted.getSnapshot().draftSession).toEqual({
        agentId: "custom-detected-b",
        model: "b-2",
        effort: "low",
      });
      // Do not falsely flag the remembered choice unavailable while base options are still loading.
      expect(restarted.draftConfigUnavailable()).toBe(false);

      // Once base options arrive without the remembered model, it is flagged cleanly.
      pendingProbe.resolve([
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "b-1", options: [{ value: "b-1", name: "B1" }] },
      ]);
      await settle();
      expect(restarted.draftConfigUnavailable()).toBe(true);
      restarted.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("avoids flashing unavailable during non-default model recovery, preserves default Agent on historical setConfig, and falls back when base probe fails", async () => {
    const store = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      removeItem: (key: string) => { store.delete(key); },
      clear: () => { store.clear(); },
      key: (index: number) => [...store.keys()][index] ?? null,
      get length() { return store.size; },
    } as Storage;
    vi.stubGlobal("window", { localStorage: fakeStorage });
    try {
      const agentA: AgentDescriptor = {
        id: "custom-detected-a", name: "Agent A", source: "detected",
        adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
      };
      const agentB: AgentDescriptor = {
        id: "custom-detected-b", name: "Agent B", source: "detected",
        adapterVersion: "local", agentVersion: "1.0", available: true, reason: null, probedAt: 1,
      };
      const baseB: AcpConfigOption[] = [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "b-default", options: [{ value: "b-default", name: "Default" }, { value: "b-alt", name: "Alt" }] },
      ];
      const altB: AcpConfigOption[] = [
        { id: "model", name: "Model", category: "model", type: "select", currentValue: "b-alt", options: [{ value: "b-default", name: "Default" }, { value: "b-alt", name: "Alt" }] },
        { id: "thought_level", name: "Effort", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "high", name: "High" }] },
      ];

      // 1) Remember non-default model + effort on Agent B, then restart and verify zero unavailable flash.
      fakeStorage.setItem(
        "weibo-im.agent-panel.draft-preferences",
        JSON.stringify({ agentId: "custom-detected-b", byAgent: { "custom-detected-b": { model: "b-alt", effort: "high" } } })
      );
      vi.mocked(transport.fetchAgents).mockResolvedValue([agentA, agentB]);
      const baseProbe = deferred<AcpConfigOption[]>();
      const modelProbe = deferred<AcpConfigOption[]>();
      vi.mocked(transport.fetchDraftAgentOptions).mockImplementationOnce(() => baseProbe.promise);
      const modelLookup = vi.spyOn(transport, "fetchDraftModelOptions").mockImplementationOnce(() => modelProbe.promise);

      controller.stop();
      const recovered = new AgentController({ conversationKey: "group:101", conversationName: "河湾读书群" });
      let sawUnavailableFlash = false;
      recovered.subscribe(() => {
        if (recovered.draftConfigUnavailable()) sawUnavailableFlash = true;
      });
      recovered.start();
      await settle();

      baseProbe.resolve(baseB);
      await settle();
      expect(sawUnavailableFlash).toBe(false);
      expect(modelLookup).toHaveBeenCalledWith("custom-detected-b", "b-alt", expect.anything());
      modelProbe.resolve(altB);
      await settle();
      expect(recovered.draftConfigUnavailable()).toBe(false);
      expect(agentModelOptions(recovered.optionsForDraft()).effort?.currentValue).toBe("high");

      // 2) Switching a historical Agent B session config must not overwrite Agent A as the default Agent,
      // and openComposer() refreshes model effort when draftSession.model was synced to a non-default model.
      recovered.updateDraftSession({ agentId: "custom-detected-a" });
      await settle();
      vi.mocked(transport.fetchSessionDetail).mockImplementation(async (id) => ({
        ok: true,
        session: record(id, { agentId: id === "s-hist-b" ? "custom-detected-b" : "claude" }),
        configOptions: baseB,
        busy: false,
      }));
      recovered.selectSession("s-hist-b");
      await settle();
      replay("s-hist-b");
      vi.spyOn(transport, "setSessionConfig").mockResolvedValueOnce(altB);
      await recovered.setConfig("model", "b-alt");
      const savedAfterHist = JSON.parse(fakeStorage.getItem("weibo-im.agent-panel.draft-preferences") ?? "{}") as {
        agentId: string | null;
        byAgent: Record<string, { model: string | null; effort: string | null }>;
      };
      expect(savedAfterHist.agentId).toBe("custom-detected-a");
      expect(savedAfterHist.byAgent["custom-detected-b"]).toEqual({ model: "b-alt", effort: null });

      modelLookup.mockClear();
      modelLookup.mockResolvedValueOnce(altB);
      recovered.updateDraftSession({ agentId: "custom-detected-b" });
      recovered.selectSession("s-hist-b");
      await settle();
      recovered.openComposer();
      await settle();
      expect(modelLookup).toHaveBeenCalledWith("custom-detected-b", "b-alt", expect.anything());
      recovered.stop();

      // 3) When base option probing fails, do not silently send invisible remembered model/effort.
      fakeStorage.setItem(
        "weibo-im.agent-panel.draft-preferences",
        JSON.stringify({ agentId: "custom-detected-b", byAgent: { "custom-detected-b": { model: "b-alt", effort: "high" } } })
      );
      vi.mocked(transport.fetchDraftAgentOptions).mockRejectedValueOnce(new Error("probe failed"));
      const fallback = new AgentController({ conversationKey: "group:101", conversationName: "河湾读书群" });
      const create = vi.spyOn(transport, "createSession").mockResolvedValueOnce({
        ok: true,
        session: record("s-fallback", { agentId: "custom-detected-b", promptCount: 0 }),
        configOptions: [],
        busy: false,
      });
      fallback.start();
      await settle();
      expect(fallback.getSnapshot().draftAgentOptionsState).toBe("unavailable");
      fallback.updateDraft("探测失败按默认发");
      await fallback.submitDraft();
      expect(create).toHaveBeenCalledWith(
        { agentId: "custom-detected-b", model: undefined, effort: undefined, conversationKey: "group:101" },
        expect.anything()
      );
      fallback.stop();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
