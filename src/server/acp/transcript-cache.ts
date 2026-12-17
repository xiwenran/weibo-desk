import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AgentSessionEvent } from "@/types/agent";
import { resolveDataDirectory } from "./env";

const SNAPSHOT_DIR_NAME = "agent-transcripts";
const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;
const SAFE_SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;

interface PersistedTranscriptFile {
  version: 1;
  sessionId: string;
  updatedAt: number;
  events: AgentSessionEvent[];
}

function snapshotFilePath(sessionId: string): string | null {
  if (!SAFE_SESSION_ID.test(sessionId)) return null;
  return path.join(resolveDataDirectory(), SNAPSHOT_DIR_NAME, `${sessionId}.json`);
}

function extractTextChunk(event: AgentSessionEvent): { kind: string; turnId: string | null; text: string } | null {
  if (event.type !== "update") return null;
  const update = event.update;
  if (
    update.sessionUpdate !== "agent_message_chunk" &&
    update.sessionUpdate !== "agent_thought_chunk" &&
    update.sessionUpdate !== "user_message_chunk"
  ) {
    return null;
  }
  const content = (update as { content?: unknown }).content;
  if (!content || typeof content !== "object") return null;
  const block = content as { type?: unknown; text?: unknown };
  if (block.type !== "text" || typeof block.text !== "string") return null;
  return { kind: update.sessionUpdate, turnId: event.turnId, text: block.text };
}

/**
 * Merges consecutive text chunks of the same kind and turn so a multi-thousand-token reply
 * persists as a few compact events and replays in a couple of milliseconds.
 */
export function compactTranscriptEvents(events: readonly AgentSessionEvent[]): AgentSessionEvent[] {
  const compacted: AgentSessionEvent[] = [];
  for (const event of events) {
    if (
      event.type === "ping" ||
      event.type === "replay_start" ||
      event.type === "replay_end" ||
      event.type === "permission_request" ||
      event.type === "permission_resolved"
    ) {
      continue;
    }
    if (
      event.type === "session_error" &&
      (event.code === "PROCESS_IDLE" || event.code === "SESSION_CLOSED")
    ) {
      continue;
    }

    const current = extractTextChunk(event);
    const previous = compacted.length > 0 ? compacted[compacted.length - 1] : null;
    const prevChunk = previous ? extractTextChunk(previous) : null;
    if (current && prevChunk && current.kind === prevChunk.kind && current.turnId === prevChunk.turnId) {
      compacted[compacted.length - 1] = {
        type: "update",
        sessionId: event.sessionId,
        turnId: current.turnId,
        update: {
          sessionUpdate: current.kind as "agent_message_chunk" | "agent_thought_chunk" | "user_message_chunk",
          content: { type: "text", text: prevChunk.text + current.text },
        },
      };
      continue;
    }
    compacted.push(event);
  }
  return compacted;
}

export function readTranscriptSnapshot(sessionId: string): AgentSessionEvent[] | null {
  const file = snapshotFilePath(sessionId);
  if (!file) return null;
  try {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX_SNAPSHOT_BYTES) return null;
    const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const parsed = raw as Partial<PersistedTranscriptFile>;
    if (parsed.version !== 1 || parsed.sessionId !== sessionId || !Array.isArray(parsed.events)) {
      return null;
    }
    return parsed.events.length > 0 ? parsed.events : null;
  } catch {
    return null;
  }
}

export function writeTranscriptSnapshot(sessionId: string, rawEvents: readonly AgentSessionEvent[]): void {
  const file = snapshotFilePath(sessionId);
  if (!file) return;
  const events = compactTranscriptEvents(rawEvents);
  if (events.length === 0) return;

  const payload: PersistedTranscriptFile = {
    version: 1,
    sessionId,
    updatedAt: Math.floor(Date.now() / 1000),
    events,
  };
  const serialized = JSON.stringify(payload);
  if (Buffer.byteLength(serialized, "utf8") > MAX_SNAPSHOT_BYTES) return;

  const dir = path.dirname(file);
  let tempPath: string | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const suffix = randomBytes(3).toString("hex");
    tempPath = path.join(dir, `.${sessionId}.tmp-${process.pid}-${suffix}`);
    const fd = fs.openSync(tempPath, "wx", 0o600);
    try {
      fs.writeFileSync(fd, serialized, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempPath, file);
    tempPath = null;
  } catch {
    if (tempPath) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
    }
  }
}

export function deleteTranscriptSnapshot(sessionId: string): void {
  const file = snapshotFilePath(sessionId);
  if (!file) return;
  try {
    fs.rmSync(file, { force: true });
  } catch {
    // Ignore cleanup failure.
  }
}
