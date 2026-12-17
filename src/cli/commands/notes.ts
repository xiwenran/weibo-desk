import type {
  NotesReadResult,
  NotesSearchResult,
  NotesStatusResult,
  NotesTreeResult,
} from "@/server/notes/reader";
import { parseCommandArgs, parseIntegerOption, requireStringOption } from "../args";
import { connectToDesktop } from "../client";
import { shouldRenderJson, writeJson, type CliContext } from "../context";
import { EXIT_SUCCESS, UsageError } from "../errors";
import { renderTable, toSingleLine, truncateToWidth } from "../format";
import { NOTES_HELP, NOTES_USAGE } from "../help";

interface NotesStatusEnvelope extends NotesStatusResult {
  ok: boolean;
}

interface NotesTreeEnvelope extends NotesTreeResult {
  ok: boolean;
}

interface NotesSearchEnvelope extends NotesSearchResult {
  ok: boolean;
}

interface NotesReadEnvelope extends NotesReadResult {
  ok: boolean;
}

export async function runNotes(context: CliContext, argv: string[]): Promise<number> {
  const parsed = parseCommandArgs(
    argv,
    {
      dir: { type: "string" },
      depth: { type: "string" },
      limit: { type: "string" },
      path: { type: "string" },
      "start-line": { type: "string" },
      "max-lines": { type: "string" },
    },
    NOTES_USAGE
  );
  if (parsed.helpRequested) {
    context.stdout(NOTES_HELP);
    return EXIT_SUCCESS;
  }

  const subcommand = parsed.positionals[0];
  if (!subcommand) {
    throw new UsageError("expected subcommand: status, tree, search <query>, or read --path <file>", NOTES_USAGE);
  }

  const { client } = await connectToDesktop(context, parsed.global.server);

  if (subcommand === "status") {
    const response = await client.getJson<NotesStatusEnvelope>("/api/notes/status", {});
    if (shouldRenderJson(context, parsed.global)) {
      writeJson(context, response);
    } else {
      const excluded = response.excludedDirs.length > 0 ? response.excludedDirs.join(", ") : "(none)";
      context.stdout(
        [
          `Enabled: ${response.enabled ? "yes" : "no"}`,
          `Root: ${response.displayRoot}`,
          `Exists: ${response.exists ? "yes" : "no"}`,
          `Excluded: ${excluded}`,
          `Markdown files: ${response.markdownCount}${response.truncated ? "+" : ""}`,
        ].join("\n") + "\n"
      );
    }
    return EXIT_SUCCESS;
  }

  if (subcommand === "tree") {
    const dir = requireStringOption(parsed.values, "dir");
    const depth = parseIntegerOption(requireStringOption(parsed.values, "depth"), "--depth", 2, 1, 4, NOTES_USAGE);
    const limit = parseIntegerOption(requireStringOption(parsed.values, "limit"), "--limit", 100, 1, 200, NOTES_USAGE);
    const query: Record<string, string | number> = { depth, limit };
    if (dir !== undefined) query.dir = dir;

    const response = await client.getJson<NotesTreeEnvelope>("/api/notes/tree", query);
    if (shouldRenderJson(context, parsed.global)) {
      writeJson(context, response);
    } else if (response.entries.length === 0) {
      context.stdout("No Markdown notes found.\n");
    } else {
      context.stdout(
        renderTable(
          ["KIND", "PATH", "SIZE"],
          response.entries.map((entry) => [
            entry.kind,
            truncateToWidth(toSingleLine(entry.path), 72),
            entry.kind === "file" && typeof entry.size === "number" ? `${entry.size}B` : "-",
          ])
        )
      );
      if (response.truncated) {
        context.stdout("(truncated; pass --dir or increase --limit to inspect further)\n");
      }
    }
    return EXIT_SUCCESS;
  }

  if (subcommand === "search") {
    const queryText = parsed.positionals.slice(1).join(" ").trim();
    if (!queryText) {
      throw new UsageError("weibo-im notes search requires a <query>", NOTES_USAGE);
    }
    const dir = requireStringOption(parsed.values, "dir");
    const limit = parseIntegerOption(requireStringOption(parsed.values, "limit"), "--limit", 20, 1, 30, NOTES_USAGE);
    const query: Record<string, string | number> = { q: queryText, limit };
    if (dir !== undefined) query.dir = dir;

    const response = await client.getJson<NotesSearchEnvelope>("/api/notes/search", query);
    if (shouldRenderJson(context, parsed.global)) {
      writeJson(context, response);
    } else if (response.hits.length === 0) {
      context.stdout("No matching notes found.\n");
    } else {
      context.stdout(
        renderTable(
          ["PATH", "LINE", "SNIPPET"],
          response.hits.map((hit) => [
            truncateToWidth(toSingleLine(hit.path), 40),
            String(hit.line),
            truncateToWidth(toSingleLine(hit.snippet), 72),
          ])
        )
      );
      if (response.truncated) {
        context.stdout("(truncated; refine your query or pass --dir)\n");
      }
    }
    return EXIT_SUCCESS;
  }

  if (subcommand === "read") {
    const notePath = requireStringOption(parsed.values, "path")?.trim();
    if (!notePath) {
      throw new UsageError("weibo-im notes read requires --path <relative_path>", NOTES_USAGE);
    }
    if (parsed.positionals.length > 1) {
      throw new UsageError("pass the note file with explicit --path <relative_path>", NOTES_USAGE);
    }
    const startLine = parseIntegerOption(
      requireStringOption(parsed.values, "start-line"),
      "--start-line",
      1,
      1,
      1_000_000,
      NOTES_USAGE
    );
    const maxLines = parseIntegerOption(
      requireStringOption(parsed.values, "max-lines"),
      "--max-lines",
      300,
      1,
      500,
      NOTES_USAGE
    );

    const response = await client.getJson<NotesReadEnvelope>("/api/notes/read", {
      path: notePath,
      startLine,
      maxLines,
    });
    if (shouldRenderJson(context, parsed.global)) {
      writeJson(context, response);
    } else {
      context.stdout(
        [
          `Path: ${response.path} (lines ${response.startLine}-${response.endLine} of ${response.totalLines}${response.truncated ? ", truncated" : ""})`,
          "",
          response.content,
        ].join("\n") + "\n"
      );
    }
    return EXIT_SUCCESS;
  }

  throw new UsageError(
    `unknown notes subcommand '${subcommand}'. Expected status, tree, search, or read`,
    NOTES_USAGE
  );
}
