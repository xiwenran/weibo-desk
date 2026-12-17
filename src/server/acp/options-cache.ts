import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AcpConfigOption, AgentId } from "@/types/agent";
import { resolveDataDirectory } from "./env";

const CACHE_FILE_NAME = "agent-options-cache.json";
const MAX_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_MODELS_PER_AGENT = 64;

interface CachedModelEntry {
  configOptions: AcpConfigOption[];
  probedAt: number;
}

interface PersistedAgentOptionsEntry {
  fingerprint: string;
  probedAt: number;
  configOptions?: AcpConfigOption[];
  byModel?: Record<string, CachedModelEntry>;
}

interface PersistedAgentOptionsFile {
  version: 1;
  agents: Record<string, PersistedAgentOptionsEntry>;
}

function cacheFilePath(): string {
  return path.join(resolveDataDirectory(), CACHE_FILE_NAME);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidConfigOption(value: unknown): value is AcpConfigOption {
  if (!isObject(value)) return false;
  if (typeof value.id !== "string" || typeof value.name !== "string") return false;
  return value.type === "select" || value.type === "boolean";
}

function parseConfigOptions(value: unknown): AcpConfigOption[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every(isValidConfigOption)) return undefined;
  return value;
}

function readCacheFile(): PersistedAgentOptionsFile {
  const file = cacheFilePath();
  try {
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > MAX_CACHE_BYTES) {
      return { version: 1, agents: {} };
    }
    const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!isObject(raw) || raw.version !== 1 || !isObject(raw.agents)) {
      return { version: 1, agents: {} };
    }
    const agents: Record<string, PersistedAgentOptionsEntry> = {};
    for (const [agentId, entry] of Object.entries(raw.agents)) {
      if (!isObject(entry) || typeof entry.fingerprint !== "string" || typeof entry.probedAt !== "number") {
        continue;
      }
      const configOptions = parseConfigOptions(entry.configOptions);
      let byModel: Record<string, CachedModelEntry> | undefined;
      if (isObject(entry.byModel)) {
        const parsedModels: Record<string, CachedModelEntry> = {};
        for (const [model, modelEntry] of Object.entries(entry.byModel).slice(0, MAX_MODELS_PER_AGENT)) {
          if (!isObject(modelEntry) || typeof modelEntry.probedAt !== "number") continue;
          const modelOptions = parseConfigOptions(modelEntry.configOptions);
          if (modelOptions) {
            parsedModels[model] = { configOptions: modelOptions, probedAt: modelEntry.probedAt };
          }
        }
        if (Object.keys(parsedModels).length > 0) {
          byModel = parsedModels;
        }
      }
      if (configOptions !== undefined || byModel !== undefined) {
        agents[agentId] = {
          fingerprint: entry.fingerprint,
          probedAt: entry.probedAt,
          ...(configOptions !== undefined ? { configOptions } : {}),
          ...(byModel !== undefined ? { byModel } : {}),
        };
      }
    }
    return { version: 1, agents };
  } catch {
    return { version: 1, agents: {} };
  }
}

function writeCacheFile(cache: PersistedAgentOptionsFile): void {
  const file = cacheFilePath();
  const dir = path.dirname(file);
  let tempPath: string | null = null;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const suffix = randomBytes(3).toString("hex");
    tempPath = path.join(dir, `.${CACHE_FILE_NAME}.tmp-${process.pid}-${suffix}`);
    const fd = fs.openSync(tempPath, "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(cache, null, 2) + "\n", "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tempPath, file);
    tempPath = null;
  } catch {
    // Disk cache persistence is best-effort; in-memory probe state remains authoritative.
    if (tempPath) {
      try {
        fs.rmSync(tempPath, { force: true });
      } catch {
        // Ignore cleanup failure.
      }
    }
  }
}

export function readPersistedAgentOptions(
  agentId: AgentId,
  fingerprint: string
): { configOptions: AcpConfigOption[]; probedAt: number } | undefined {
  const entry = readCacheFile().agents[agentId];
  if (!entry || entry.fingerprint !== fingerprint || entry.configOptions === undefined) {
    return undefined;
  }
  return { configOptions: entry.configOptions, probedAt: entry.probedAt };
}

export function readPersistedModelOptions(
  agentId: AgentId,
  fingerprint: string,
  model: string
): { configOptions: AcpConfigOption[]; probedAt: number } | undefined {
  const entry = readCacheFile().agents[agentId];
  if (!entry || entry.fingerprint !== fingerprint) {
    return undefined;
  }
  const modelEntry = entry.byModel?.[model];
  if (!modelEntry) return undefined;
  return { configOptions: modelEntry.configOptions, probedAt: modelEntry.probedAt };
}

export function writePersistedAgentOptions(
  agentId: AgentId,
  fingerprint: string,
  configOptions: AcpConfigOption[],
  probedAt: number
): void {
  const cache = readCacheFile();
  const existing = cache.agents[agentId];
  const keepModels = existing && existing.fingerprint === fingerprint ? existing.byModel : undefined;
  cache.agents[agentId] = {
    fingerprint,
    probedAt,
    configOptions,
    ...(keepModels ? { byModel: keepModels } : {}),
  };
  writeCacheFile(cache);
}

export function writePersistedModelOptions(
  agentId: AgentId,
  fingerprint: string,
  model: string,
  configOptions: AcpConfigOption[],
  probedAt: number
): void {
  const cache = readCacheFile();
  const existing = cache.agents[agentId];
  const base = existing && existing.fingerprint === fingerprint
    ? existing
    : { fingerprint, probedAt };
  const nextByModel: Record<string, CachedModelEntry> = { ...(base.byModel ?? {}) };
  nextByModel[model] = { configOptions, probedAt };

  const keys = Object.keys(nextByModel);
  if (keys.length > MAX_MODELS_PER_AGENT) {
    keys
      .sort((a, b) => (nextByModel[a]?.probedAt ?? 0) - (nextByModel[b]?.probedAt ?? 0))
      .slice(0, keys.length - MAX_MODELS_PER_AGENT)
      .forEach((oldest) => {
        delete nextByModel[oldest];
      });
  }

  cache.agents[agentId] = {
    ...base,
    fingerprint,
    probedAt: Math.max(base.probedAt, probedAt),
    byModel: nextByModel,
  };
  writeCacheFile(cache);
}

export function invalidatePersistedAgentOptions(agentId?: AgentId): void {
  const file = cacheFilePath();
  if (!agentId) {
    try {
      fs.rmSync(file, { force: true });
    } catch {
      // Ignore cleanup failure.
    }
    return;
  }
  const cache = readCacheFile();
  if (!(agentId in cache.agents)) return;
  delete cache.agents[agentId];
  writeCacheFile(cache);
}

export function prunePersistedAgentOptions(configuredIds: ReadonlySet<string>): void {
  const cache = readCacheFile();
  let changed = false;
  for (const id of Object.keys(cache.agents)) {
    if (!configuredIds.has(id)) {
      delete cache.agents[id];
      changed = true;
    }
  }
  if (changed) {
    writeCacheFile(cache);
  }
}
