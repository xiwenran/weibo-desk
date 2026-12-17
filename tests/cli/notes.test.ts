import { afterEach, describe, expect, it } from "vitest";
import { EXIT_SUCCESS, EXIT_USAGE } from "@/cli/errors";
import { runCli } from "@/cli/run";
import { createTestContext, startMockServer, type MockServer } from "./helpers";

describe("weibo-im notes CLI", () => {
  let server: MockServer | null = null;

  afterEach(async () => {
    if (server) {
      await server.close();
      server = null;
    }
  });

  it("supports status, tree, search, and read with explicit --path", async () => {
    server = await startMockServer({
      "/api/notes/status": {
        json: {
          ok: true,
          enabled: true,
          displayRoot: "~/Obsidian",
          exists: true,
          excludedDirs: ["私密"],
          markdownCount: 12,
          truncated: false,
        },
      },
      "/api/notes/tree": {
        json: {
          ok: true,
          displayRoot: "~/Obsidian",
          dir: "",
          depth: 2,
          count: 1,
          truncated: false,
          entries: [{ path: "PersonalWiki/a.md", name: "a.md", kind: "file", size: 128 }],
        },
      },
      "/api/notes/search": {
        json: {
          ok: true,
          displayRoot: "~/Obsidian",
          query: "Obsidian",
          dir: "",
          count: 1,
          scannedFiles: 12,
          truncated: false,
          hits: [{ path: "PersonalWiki/a.md", line: 3, snippet: "关于 Obsidian 的笔记" }],
        },
      },
      "/api/notes/read": {
        json: {
          ok: true,
          displayRoot: "~/Obsidian",
          path: "PersonalWiki/a.md",
          totalLines: 10,
          startLine: 1,
          endLine: 10,
          truncated: false,
          bytes: 42,
          content: "# 测试笔记\n内容",
        },
      },
    });

    const statusCap = createTestContext();
    expect(await runCli(["notes", "status", "--server", server.url, "--json"], statusCap.context)).toBe(EXIT_SUCCESS);
    expect(JSON.parse(statusCap.stdout())).toMatchObject({ ok: true, enabled: true, markdownCount: 12 });

    const treeCap = createTestContext();
    expect(
      await runCli(["notes", "tree", "--depth", "2", "--limit", "50", "--server", server.url, "--json"], treeCap.context)
    ).toBe(EXIT_SUCCESS);
    expect(server.requestsFor("/api/notes/tree")[0].query).toMatchObject({ depth: "2", limit: "50" });

    const searchCap = createTestContext();
    expect(
      await runCli(["notes", "search", "Obsidian", "--limit", "10", "--server", server.url, "--json"], searchCap.context)
    ).toBe(EXIT_SUCCESS);
    expect(server.requestsFor("/api/notes/search")[0].query).toMatchObject({ q: "Obsidian", limit: "10" });

    const readCap = createTestContext();
    expect(
      await runCli(
        ["notes", "read", "--path", "PersonalWiki/a.md", "--max-lines", "100", "--server", server.url, "--json"],
        readCap.context
      )
    ).toBe(EXIT_SUCCESS);
    expect(server.requestsFor("/api/notes/read")[0].query).toMatchObject({
      path: "PersonalWiki/a.md",
      startLine: "1",
      maxLines: "100",
    });
  });

  it("rejects notes read without explicit --path", async () => {
    server = await startMockServer({});
    const cap = createTestContext();
    const exitCode = await runCli(["notes", "read", "PersonalWiki/a.md", "--server", server.url], cap.context);
    expect(exitCode).toBe(EXIT_USAGE);
    expect(cap.stderr()).toContain("--path");
  });
});
