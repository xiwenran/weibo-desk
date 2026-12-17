import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseBloggerUid } from "@/server/feed/weibo-feed";
import {
  getBloggerPost,
  listBloggerPosts,
  listFollowedBloggers,
  removeFollowedBlogger,
  updatePostLongText,
  upsertBloggerPosts,
  upsertFollowedBlogger,
} from "@/server/feed/store";
import {
  exportDiscussionToObsidianInbox,
  listObsidianTargetDirs,
  loadNotesExportSettings,
  saveNotesExportSettings,
} from "@/server/feed/obsidian-export";
import { composePrompt } from "@/server/acp/context";

describe("Weibo Desk feed parsing, storage and Obsidian inbox export", () => {
  it("parses plain UID and Weibo profile URLs while rejecting non-Weibo URLs", () => {
    expect(parseBloggerUid("1401527553")).toBe("1401527553");
    expect(parseBloggerUid("https://www.weibo.com/u/1401527553")).toBe("1401527553");
    expect(parseBloggerUid("https://m.weibo.cn/u/1401527553?tabtype=feed")).toBe("1401527553");
    expect(() => parseBloggerUid("https://example.com/u/1401527553")).toThrow();
    expect(() => parseBloggerUid("not-a-uid")).toThrow();
  });

  it("stores followed bloggers, posts, longtext expansion, and search queries in SQLite", () => {
    const accountId = "uid:9001";
    const blogger = upsertFollowedBlogger(accountId, {
      uid: "1401527553",
      screenName: "tombkeeper",
      avatarUrl: "https://tvax1.sinaimg.cn/test.jpg",
      description: "test desc",
      followersCount: 1000,
    });
    expect(blogger.screenName).toBe("tombkeeper");
    expect(listFollowedBloggers(accountId).map((b) => b.uid)).toContain("1401527553");

    const saved = upsertBloggerPosts(accountId, [
      {
        post: {
          uid: "1401527553",
          authorName: "tombkeeper",
          authorAvatar: "",
          postId: "5376722112352483",
          mblogid: "RwbTl9RZh",
          createdAtTs: 1797400000,
          createdAtText: "Wed Dec 16 12:05:09 +0800 2026",
          textRaw: "AI 发展到一定阶段，必然利好医美",
          longText: null,
          isLongText: true,
          picUrls: [],
          retweet: null,
          sourceUrl: "https://weibo.com/1401527553/RwbTl9RZh",
          repostsCount: 12,
          commentsCount: 34,
          attitudesCount: 56,
          fetchedAt: 1797400100,
        },
        rawJson: "{}",
      },
    ]);
    expect(saved).toBe(1);

    updatePostLongText(accountId, "5376722112352483", "完整长文内容：AI 时代底层逻辑拆解");
    const fetched = getBloggerPost(accountId, "5376722112352483");
    expect(fetched?.longText).toBe("完整长文内容：AI 时代底层逻辑拆解");

    const matched = listBloggerPosts(accountId, { search: "底层逻辑" });
    expect(matched).toHaveLength(1);
    expect(matched[0].postId).toBe("5376722112352483");

    removeFollowedBlogger(accountId, "1401527553");
    expect(listFollowedBloggers(accountId).some((b) => b.uid === "1401527553")).toBe(false);
  });

  it("atomically exports discussion and original post draft into the inbox directory", () => {
    const tmpInbox = fs.mkdtempSync(path.join(os.tmpdir(), "weibo-desk-inbox-"));
    try {
      const result = exportDiscussionToObsidianInbox({
        title: "tombkeeper-AI观点拆解",
        inboxDir: tmpInbox,
        now: new Date(2026, 11, 16, 13, 30),
        post: {
          uid: "1401527553",
          authorName: "tombkeeper",
          authorAvatar: "",
          postId: "5376462665553086",
          mblogid: "Rw58SniBU",
          createdAtTs: 1797400000,
          createdAtText: "Tue Dec 15 18:54:12 +0800 2026",
          textRaw: "AI 发展到一定阶段，必然利好医美。",
          longText: null,
          isLongText: false,
          picUrls: [],
          retweet: null,
          sourceUrl: "https://weibo.com/1401527553/Rw58SniBU",
          repostsCount: 1,
          commentsCount: 2,
          attitudesCount: 3,
          fetchedAt: 1797400100,
        },
        entries: [
          { role: "user", text: "帮我拆解这条微博的反常识切口" },
          { role: "agent", text: "1. 钩子用反常识结论开场；2. 用底层供需逻辑自洽。" },
        ],
      });
      expect(fs.existsSync(result.filePath)).toBe(true);
      expect(result.fileName.startsWith("2026-12-16-微博讨论-")).toBe(true);
      const md = fs.readFileSync(result.filePath, "utf8");
      expect(md).toContain("source: weibo-desk");
      expect(md).toContain("status: inbox-draft");
      expect(md).toContain("https://weibo.com/1401527553/Rw58SniBU");
      expect(md).toContain("### 我");
      expect(md).toContain("### Agent");
      expect(fs.readdirSync(tmpInbox)).toEqual([result.fileName]);
    } finally {
      fs.rmSync(tmpInbox, { recursive: true, force: true });
    }
  });

  it("dynamically scans folders, remembers last target, blocks path traversal, and injects read-only post pointer", () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "weibo-desk-vault-"));
    const tmpRoot = path.join(tmpBase, "MyNotes");
    const settingsFile = path.join(tmpBase, "export-settings.json");
    fs.mkdirSync(path.join(tmpRoot, "Inbox"), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, "Reading", "Weibo"), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, ".obsidian"), { recursive: true });
    try {
      const savedSettings = saveNotesExportSettings({ notesRoot: tmpRoot }, settingsFile);
      expect(savedSettings.notesRoot).toBe(path.resolve(tmpRoot));

      const scanned = listObsidianTargetDirs(undefined, settingsFile);
      expect(scanned[0]).toEqual({ label: "笔记库根目录（直接保存）", relativeDir: "" });
      expect(scanned.map((item) => item.relativeDir)).toContain("Inbox");
      expect(scanned.map((item) => item.relativeDir)).toContain("Reading/Weibo");
      expect(scanned.some((item) => item.relativeDir.includes(".obsidian"))).toBe(false);

      expect(() =>
        exportDiscussionToObsidianInbox({
          title: "bad",
          obsidianRoot: tmpRoot,
          settingsFile,
          targetDir: "../escape",
          entries: [{ role: "agent", text: "summary" }],
        })
      ).toThrow();

      const ok = exportDiscussionToObsidianInbox({
        title: "AI观点总结",
        obsidianRoot: tmpRoot,
        settingsFile,
        targetDir: "Reading/Weibo",
        customMarkdown: "这是用户确认后的总结正文",
        entries: [],
      });
      expect(ok.relativePath.startsWith("Reading/Weibo/")).toBe(true);
      expect(fs.readFileSync(ok.filePath, "utf8")).toContain("这是用户确认后的总结正文");
      expect(loadNotesExportSettings(undefined, settingsFile).lastTargetDir).toBe("Reading/Weibo");
    } finally {
      fs.rmSync(tmpBase, { recursive: true, force: true });
    }

    const composed = composePrompt("帮我拆解这条微博", [], "5376722112352483");
    expect(composed).toContain('<weibo-desk-post id="5376722112352483" />');
    expect(composed).toContain("weibo-im feed post 5376722112352483");
    expect(composed).toContain("weibo-im feed comments 5376722112352483");
  });

  it("derives url_struct images (upgraded to https), non-image titles, and retweet pics from stored raw_json", () => {
    const accountId = "uid:9002";
    upsertFollowedBlogger(accountId, {
      uid: "1401527553",
      screenName: "tombkeeper",
      avatarUrl: "",
      description: "",
      followersCount: 100,
    });
    const rawStatus = {
      idstr: "5377138832179769",
      text_raw: "转发 //@黄米高MW: 见图 http://t.cn/AXQxyI2u",
      url_struct: [
        {
          short_url: "http://t.cn/A6rro2Q1",
          long_url: "https://weibo.com/1401527553/PnwChzVdW",
          url_title: "微博正文",
        },
        {
          short_url: "http://t.cn/AXQxyI2u",
          long_url: "https://photo.weibo.com/h5/comment/compic_id/1022:abc",
          url_title: "查看图片",
          pic_ids: ["pic1"],
          pic_infos: {
            pic1: {
              bmiddle: { url: "http://wx3.sinaimg.cn/bmiddle/pic1.jpg" },
              large: { url: "http://wx3.sinaimg.cn/large/pic1.jpg" },
            },
          },
        },
      ],
      retweeted_status: {
        idstr: "5376462665553086",
        text_raw: "原博参考 http://t.cn/A6rro2Q1",
        pic_ids: ["rt1"],
        pic_infos: {
          rt1: {
            bmiddle: { url: "http://wx1.sinaimg.cn/bmiddle/rt1.jpg" },
            large: { url: "http://wx1.sinaimg.cn/large/rt1.jpg" },
          },
        },
      },
    };
    upsertBloggerPosts(accountId, [
      {
        post: {
          uid: "1401527553",
          authorName: "tombkeeper",
          authorAvatar: "",
          postId: "5377138832179769",
          mblogid: "RwTest1",
          createdAtTs: 1797493260,
          createdAtText: "Thu Dec 17 15:41:00 +0800 2026",
          textRaw: rawStatus.text_raw,
          longText: null,
          isLongText: false,
          picUrls: [],
          retweet: {
            postId: "5376462665553086",
            mblogid: "RwOrig1",
            authorUid: "1401527553",
            authorName: "tombkeeper",
            text: rawStatus.retweeted_status.text_raw,
            picUrls: [],
            sourceUrl: "https://weibo.com/1401527553/RwOrig1",
          },
          sourceUrl: "https://weibo.com/1401527553/RwTest1",
          repostsCount: 1,
          commentsCount: 2,
          attitudesCount: 3,
          fetchedAt: 1797493300,
        },
        rawJson: JSON.stringify(rawStatus),
      },
    ]);

    const loaded = getBloggerPost(accountId, "5377138832179769");
    expect(loaded).not.toBeNull();
    const imgLink = loaded?.urlLinks?.find((link) => link.shortUrl === "http://t.cn/AXQxyI2u");
    expect(imgLink).toEqual({
      shortUrl: "http://t.cn/AXQxyI2u",
      longUrl: "https://photo.weibo.com/h5/comment/compic_id/1022:abc",
      title: "查看图片",
      images: [
        {
          thumbUrl: "https://wx3.sinaimg.cn/bmiddle/pic1.jpg",
          largeUrl: "https://wx3.sinaimg.cn/large/pic1.jpg",
        },
      ],
    });
    expect(loaded?.retweet?.picItems).toEqual([
      {
        thumbUrl: "https://wx1.sinaimg.cn/bmiddle/rt1.jpg",
        largeUrl: "https://wx1.sinaimg.cn/large/rt1.jpg",
      },
    ]);
    expect(loaded?.retweet?.urlLinks?.some((link) => link.shortUrl === "http://t.cn/A6rro2Q1" && link.title === "微博正文")).toBe(true);
  });
});
