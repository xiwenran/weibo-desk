export interface FollowedBlogger {
  uid: string;
  screenName: string;
  avatarUrl: string;
  description: string;
  followersCount: number;
  addedAt: number;
  lastFetchedAt: number | null;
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
  sourceUrl: string;
}

export interface PostSubComment {
  id: string;
  authorName: string;
  text: string;
  createdAtText: string;
  likesCount: number;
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
