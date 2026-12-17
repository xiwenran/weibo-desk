export interface FollowedBlogger {
  uid: string;
  screenName: string;
  avatarUrl: string;
  description: string;
  followersCount: number;
  addedAt: number;
  lastFetchedAt: number | null;
}

export interface PostImage {
  thumbUrl: string;
  largeUrl: string;
}

export interface PostUrlLink {
  shortUrl: string;
  longUrl: string;
  title: string;
  images: PostImage[];
}

export interface RetweetSummary {
  postId: string;
  mblogid: string;
  authorUid: string;
  authorName: string;
  text: string;
  longText?: string | null;
  isLongText?: boolean;
  picUrls: string[];
  picItems?: PostImage[];
  urlLinks?: PostUrlLink[];
  sourceUrl: string;
}

export interface PostSubComment {
  id: string;
  authorName: string;
  text: string;
  createdAtText: string;
  likesCount: number;
  picItems?: PostImage[];
  urlLinks?: PostUrlLink[];
}

export interface PostComment {
  id: string;
  authorUid: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  createdAtText: string;
  likesCount: number;
  floorNumber: number | null;
  picItems?: PostImage[];
  urlLinks?: PostUrlLink[];
  subComments: PostSubComment[];
}

export interface BloggerPost {
  uid: string;
  authorName: string;
  authorAvatar: string;
  postId: string;
  mblogid: string;
  createdAtTs: number;
  createdAtText: string;
  textRaw: string;
  longText: string | null;
  isLongText: boolean;
  picUrls: string[];
  picItems?: PostImage[];
  urlLinks?: PostUrlLink[];
  retweet: RetweetSummary | null;
  sourceUrl: string;
  repostsCount: number;
  commentsCount: number;
  attitudesCount: number;
  fetchedAt: number;
}

export interface ExportDiscussionEntry {
  role: "user" | "agent";
  text: string;
}
