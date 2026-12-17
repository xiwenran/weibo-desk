import type { AgentId } from "@/types/agent";

export const AGENT_DRAFT_PREFERENCES_KEY = "weibo-im.agent-panel.draft-preferences";

export interface StoredAgentModelChoice {
  model: string | null;
  effort: string | null;
}

export interface StoredDraftPreferences {
  agentId: AgentId | null;
  byAgent: Record<string, StoredAgentModelChoice>;
}

const EMPTY_PREFERENCES: StoredDraftPreferences = {
  agentId: null,
  byAgent: {},
};

function storage(): Storage | null {
  try {
    if (typeof window === "undefined") return null;
    const candidate = window.localStorage;
    return candidate && typeof candidate.getItem === "function" ? candidate : null;
  } catch {
    return null;
  }
}

function asOptionalString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 200 ? value : null;
}

export function readDraftPreferences(): StoredDraftPreferences {
  const store = storage();
  if (!store) return EMPTY_PREFERENCES;
  try {
    const raw = store.getItem(AGENT_DRAFT_PREFERENCES_KEY);
    if (!raw) return EMPTY_PREFERENCES;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return EMPTY_PREFERENCES;
    const record = parsed as Record<string, unknown>;
    const agentId = asOptionalString(record.agentId) as AgentId | null;
    const byAgent: Record<string, StoredAgentModelChoice> = {};
    if (record.byAgent && typeof record.byAgent === "object" && !Array.isArray(record.byAgent)) {
      for (const [key, entry] of Object.entries(record.byAgent as Record<string, unknown>)) {
        if (!asOptionalString(key) || !entry || typeof entry !== "object" || Array.isArray(entry)) continue;
        const item = entry as Record<string, unknown>;
        byAgent[key] = {
          model: asOptionalString(item.model),
          effort: asOptionalString(item.effort),
        };
      }
    }
    return { agentId, byAgent };
  } catch {
    return EMPTY_PREFERENCES;
  }
}

function writeDraftPreferences(preferences: StoredDraftPreferences): void {
  const store = storage();
  if (!store) return;
  try {
    store.setItem(AGENT_DRAFT_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // Keep in-memory state when browser storage is unavailable.
  }
}

export function rememberDraftAgentSelection(
  agentId: AgentId | null,
  choice?: Partial<StoredAgentModelChoice>
): void {
  if (!agentId) return;
  const current = readDraftPreferences();
  const previous = current.byAgent[agentId] ?? { model: null, effort: null };
  const nextChoice: StoredAgentModelChoice = {
    model: choice && "model" in choice ? (choice.model ?? null) : previous.model,
    effort: choice && "effort" in choice ? (choice.effort ?? null) : previous.effort,
  };
  writeDraftPreferences({
    agentId,
    byAgent: {
      ...current.byAgent,
      [agentId]: nextChoice,
    },
  });
}

/** Updates only the per-Agent model/effort memory without changing the preferred default Agent. */
export function rememberAgentModelChoice(
  agentId: AgentId | null,
  choice: Partial<StoredAgentModelChoice>
): void {
  if (!agentId) return;
  const current = readDraftPreferences();
  const previous = current.byAgent[agentId] ?? { model: null, effort: null };
  const nextChoice: StoredAgentModelChoice = {
    model: "model" in choice ? (choice.model ?? null) : previous.model,
    effort: "effort" in choice ? (choice.effort ?? null) : previous.effort,
  };
  writeDraftPreferences({
    agentId: current.agentId,
    byAgent: {
      ...current.byAgent,
      [agentId]: nextChoice,
    },
  });
}

export function storedChoiceForAgent(
  preferences: StoredDraftPreferences,
  agentId: AgentId | null
): StoredAgentModelChoice {
  if (!agentId) return { model: null, effort: null };
  return preferences.byAgent[agentId] ?? { model: null, effort: null };
}
