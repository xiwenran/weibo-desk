import type { AcpConfigOption, AgentDescriptor, AgentId } from "@/types/agent";
import type { ManagedProcess } from "./process";

/**
 * Process-wide ACP runtime state (ADR-0003 D7).
 *
 * It lives on `globalThis` for the same reason the store does: `next dev` re-evaluates server
 * modules on every hot reload, and a module-level map would orphan the adapter processes it
 * held. Each entry here owns a child process, so losing the map means leaking processes.
 */
export interface AcpGlobals {
  /** App session id (or `probe:<agentId>`) -> the adapter process bound to it. */
  processes: Map<string, ManagedProcess>;
  /** Agent id -> the descriptor of the last probe and the launch configuration used. */
  probes: Map<AgentId, { fingerprint: string; descriptor: AgentDescriptor }>;
  /** Agent id -> cached default configOptions from on-demand option probes or real sessions. */
  optionProbes: Map<AgentId, { fingerprint: string; configOptions: AcpConfigOption[]; probedAt: number }>;
  /** `${agentId}\0${model}` -> cached model-specific configOptions (e.g. reasoning effort choices). */
  modelOptionProbes: Map<string, { fingerprint: string; configOptions: AcpConfigOption[]; probedAt: number }>;
  /** Launch key -> in-flight probe, so concurrent requests share one adapter spawn. */
  probing: Map<string, Promise<AgentDescriptor>>;
  /** Workspace path whose `AGENTS.md` and `CLAUDE.md` were written by this process. */
  preparedWorkspace: string | null;
  exitHookInstalled: boolean;
}

interface GlobalWithAcp {
  __weiboImAcpGlobals__?: AcpGlobals;
}

export function acpGlobals(): AcpGlobals {
  const holder = globalThis as unknown as GlobalWithAcp;
  if (!holder.__weiboImAcpGlobals__) {
    holder.__weiboImAcpGlobals__ = {
      processes: new Map(),
      probes: new Map(),
      optionProbes: new Map(),
      modelOptionProbes: new Map(),
      probing: new Map(),
      preparedWorkspace: null,
      exitHookInstalled: false,
    };
  }
  if (!holder.__weiboImAcpGlobals__.optionProbes) {
    holder.__weiboImAcpGlobals__.optionProbes = new Map();
  }
  if (!holder.__weiboImAcpGlobals__.modelOptionProbes) {
    holder.__weiboImAcpGlobals__.modelOptionProbes = new Map();
  }
  return holder.__weiboImAcpGlobals__;
}
