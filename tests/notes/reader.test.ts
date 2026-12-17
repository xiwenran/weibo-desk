import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GET as getNotesReadRoute } from "@/app/api/notes/read/route";
import { GET as getNotesSearchRoute } from "@/app/api/notes/search/route";
import { GET as getNotesStatusRoute } from "@/app/api/notes/status/route";
import { GET as getNotesTreeRoute } from "@/app/api/notes/tree/route";
import { saveNotesExportSettings } from "@/server/feed/obsidian-export";
import {
  getNotesStatus,
  listNotesTree,
  NOTES_READ_MAX_BYTES,
  NotesReadForbiddenError,
  readNote,
  searchNotes,
} from "@/server/notes/reader";

describe("read-only notes vault reader and API security", () => {
  let tmpBase: string;
  let vaultDir: string;
  let outsideDir: string;
  let settingsFile: string;

  beforeEach(() => {
    tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "weibo-desk-notes-"));
    vaultDir = path.join(tmpBase, "Obsidian");
    outsideDir = path.join(tmpBase, "Outside");
    settingsFile = path.join(tmpBase, "export-settings.json");

    fs.mkdirSync(path.join(vaultDir, "PersonalWiki", "AI"), { recursive: true });
    fs.mkdirSync(path.join(vaultDir, "私密"), { recursive: true });
    fs.mkdirSync(path.join(vaultDir, "私密公开版"), { recursive: true });
    fs.mkdirSync(path.join(vaultDir, "Private"), { recursive: true });
    fs.mkdirSync(path.join(vaultDir, ".obsidian"), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    fs.writeFileSync(
      path.join(vaultDir, "PersonalWiki", "AI", "agent-strategy.md"),
      "# Agent 策略\n\n核心观点：结合个人 Obsidian 知识库做深度分析。\n第三行内容。\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(vaultDir, "私密", "secret.md"),
      "# 机密\n\n银行卡密码 123456\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(vaultDir, "私密公开版", "public.md"),
      "# 公开思考\n\n这是可读取的公开文章。\n",
      "utf8"
    );
    fs.writeFileSync(
      path.join(vaultDir, "Private", "diary.md"),
      "# Diary\n\n个人日记敏感内容。\n",
      "utf8"
    );
    fs.writeFileSync(path.join(vaultDir, ".obsidian", "config.md"), "# hidden\n", "utf8");
    fs.writeFileSync(path.join(vaultDir, ".env"), "API_KEY=secret\n", "utf8");
    fs.writeFileSync(path.join(vaultDir, "PersonalWiki", "plain.txt"), "not markdown\n", "utf8");
    fs.writeFileSync(path.join(outsideDir, "escape.md"), "# Outside Secret\n逃逸内容\n", "utf8");

    // Symlink pointing outside the vault and symlink pointing into an excluded directory.
    fs.symlinkSync(
      path.join(outsideDir, "escape.md"),
      path.join(vaultDir, "PersonalWiki", "escape-link.md")
    );
    fs.symlinkSync(
      path.join(vaultDir, "私密", "secret.md"),
      path.join(vaultDir, "PersonalWiki", "excluded-link.md")
    );

    saveNotesExportSettings(
      {
        notesRoot: vaultDir,
        agentReadEnabled: true,
        readExcludedDirs: ["私密", "private"],
      },
      settingsFile
    );
  });

  afterEach(() => {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  });

  it("reports status, lists tree, searches, and reads markdown while filtering hidden, non-md, excluded, and symlinks", () => {
    const status = getNotesStatus({ settingsFile });
    expect(status.enabled).toBe(true);
    expect(status.exists).toBe(true);
    expect(status.markdownCount).toBe(2); // agent-strategy.md + 私密公开版/public.md

    const tree = listNotesTree({ settingsFile, depth: 3 });
    const paths = tree.entries.map((e) => e.path);
    expect(paths).toContain("PersonalWiki/AI/agent-strategy.md");
    expect(paths).toContain("私密公开版/public.md");
    expect(paths.some((p) => p.startsWith("私密/"))).toBe(false);
    expect(paths).not.toContain("私密");
    expect(paths).not.toContain("Private");
    expect(paths.some((p) => p.includes(".obsidian"))).toBe(false);
    expect(paths.some((p) => p.includes("plain.txt"))).toBe(false);
    expect(paths.some((p) => p.includes("escape-link.md"))).toBe(false);
    expect(paths.some((p) => p.includes("excluded-link.md"))).toBe(false);

    const search = searchNotes({ settingsFile, query: "Obsidian 分析" });
    expect(search.count).toBe(1);
    expect(search.hits[0].path).toBe("PersonalWiki/AI/agent-strategy.md");
    expect(search.hits[0].line).toBe(3);

    const secretSearch = searchNotes({ settingsFile, query: "银行卡密码" });
    expect(secretSearch.count).toBe(0);

    const caseExcludedSearch = searchNotes({ settingsFile, query: "个人日记" });
    expect(caseExcludedSearch.count).toBe(0);

    const note = readNote({ settingsFile, path: "PersonalWiki/AI/agent-strategy.md", startLine: 2, maxLines: 2 });
    expect(note.startLine).toBe(2);
    expect(note.endLine).toBe(3);
    expect(note.truncated).toBe(true);
    expect(note.content).toContain("核心观点");
  });

  it("enforces exact directory prefix exclusions without false positives", () => {
    expect(() => readNote({ settingsFile, path: "私密/secret.md" })).toThrow(NotesReadForbiddenError);
    expect(() => readNote({ settingsFile, path: "Private/diary.md" })).toThrow(NotesReadForbiddenError);
    const allowed = readNote({ settingsFile, path: "私密公开版/public.md" });
    expect(allowed.content).toContain("公开文章");
  });

  it("blocks path traversal, absolute paths, non-markdown files, and symlink escapes", () => {
    expect(() => readNote({ settingsFile, path: "../Outside/escape.md" })).toThrow();
    expect(() => readNote({ settingsFile, path: path.join(outsideDir, "escape.md") })).toThrow();
    expect(() => readNote({ settingsFile, path: "~/Obsidian/a.md" })).toThrow();
    expect(() => readNote({ settingsFile, path: ".obsidian/config.md" })).toThrow();
    expect(() => readNote({ settingsFile, path: "PersonalWiki/plain.txt" })).toThrow();
    expect(() => readNote({ settingsFile, path: "PersonalWiki/escape-link.md" })).toThrow();
    expect(() => readNote({ settingsFile, path: "PersonalWiki/excluded-link.md" })).toThrow(NotesReadForbiddenError);
  });

  it("blocks reading when agentReadEnabled is disabled", () => {
    saveNotesExportSettings({ agentReadEnabled: false }, settingsFile);
    expect(getNotesStatus({ settingsFile }).enabled).toBe(false);
    expect(() => listNotesTree({ settingsFile })).toThrow(NotesReadForbiddenError);
    expect(() => searchNotes({ settingsFile, query: "Agent" })).toThrow(NotesReadForbiddenError);
    expect(() =>
      readNote({ settingsFile, path: "PersonalWiki/AI/agent-strategy.md" })
    ).toThrow(NotesReadForbiddenError);
  });

  it("clamps server-side read output to 32KB byte budget", () => {
    const bigLines = Array.from({ length: 400 }, (_, i) => `Line ${i + 1}: ${"a".repeat(200)}`);
    fs.writeFileSync(path.join(vaultDir, "PersonalWiki", "big.md"), bigLines.join("\n"), "utf8");

    const result = readNote({ settingsFile, path: "PersonalWiki/big.md", maxLines: 9999 });
    expect(result.bytes).toBeLessThanOrEqual(NOTES_READ_MAX_BYTES);
    expect(result.truncated).toBe(true);
    expect(result.endLine).toBeLessThan(400);
  });

  it("rejects cross-origin browser requests on all /api/notes/* routes while allowing CLI requests", async () => {
    const prevDataDir = process.env.WEIBO_IM_DATA_DIR;
    const prevNotesDir = process.env.WEIBO_DESK_NOTES_DIR;
    process.env.WEIBO_IM_DATA_DIR = tmpBase;
    delete process.env.WEIBO_DESK_NOTES_DIR;
    try {
      const crossOriginHeaders = {
        host: "127.0.0.1:3000",
        origin: "https://evil.example",
        "sec-fetch-site": "cross-site",
      };
      const statusCross = await getNotesStatusRoute(
        new NextRequest("http://127.0.0.1:3000/api/notes/status", { headers: crossOriginHeaders })
      );
      expect(statusCross.status).toBe(403);

      const treeCross = await getNotesTreeRoute(
        new NextRequest("http://127.0.0.1:3000/api/notes/tree", { headers: crossOriginHeaders })
      );
      expect(treeCross.status).toBe(403);

      const searchCross = await getNotesSearchRoute(
        new NextRequest("http://127.0.0.1:3000/api/notes/search?q=Agent", { headers: crossOriginHeaders })
      );
      expect(searchCross.status).toBe(403);

      const readCross = await getNotesReadRoute(
        new NextRequest("http://127.0.0.1:3000/api/notes/read?path=PersonalWiki/AI/agent-strategy.md", {
          headers: crossOriginHeaders,
        })
      );
      expect(readCross.status).toBe(403);

      // CLI request without Origin header succeeds.
      const cliHeaders = { host: "127.0.0.1:3000" };
      const statusOk = await getNotesStatusRoute(
        new NextRequest("http://127.0.0.1:3000/api/notes/status", { headers: cliHeaders })
      );
      expect(statusOk.status).toBe(200);
      const payload = (await statusOk.json()) as { ok: boolean; enabled: boolean; markdownCount: number };
      expect(payload.ok).toBe(true);
      expect(payload.enabled).toBe(true);
      expect(payload.markdownCount).toBe(2);
    } finally {
      if (prevDataDir === undefined) delete process.env.WEIBO_IM_DATA_DIR;
      else process.env.WEIBO_IM_DATA_DIR = prevDataDir;
      if (prevNotesDir === undefined) delete process.env.WEIBO_DESK_NOTES_DIR;
      else process.env.WEIBO_DESK_NOTES_DIR = prevNotesDir;
    }
  });
});
