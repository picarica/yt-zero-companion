import type { Bookmark, Tag, Video, VideoChapter, VideoChannelPlaylist } from "../api";
import { parseAppTimestamp } from "../dateTime";
import { feedDate, type FeedOptions, type FeedRows } from "../pages/feedLayout";
import { formatWatchTime } from "../pages/watchRuntime";
import type { Entry } from "./library";
import { destinations, type Tab } from "./preferences";

export type Summary = Partial<Pick<Video, "title" | "channel_title" | "channel_id" | "published_at" | "duration" |
  "status" | "in_history" | "liked" | "views" | "bucket" | "found_at" | "show_from" | "is_short" | "tags" | "channel_subscriber_count">> & {
  bookmarks?: Bookmark[]; playlists?: VideoChannelPlaylist[]; avatar?: boolean;
};
export type Catalog = Record<string, Summary>;

function validDate(value?: string | null) {
  return typeof value === "string" && Number.isFinite(parseAppTimestamp(value).getTime()) ? value : null;
}

export type SavedVideo = Video & { entry: Entry };

export function savedVideo(entry: Entry, info?: Summary, prefix = ""): SavedVideo {
  const progress = entry.pending ?? entry.base;
  const published = validDate(info?.published_at);
  return {
    entry, video_id: entry.id, title: info?.title || entry.title, thumbnail: "", description: "",
    channel_id: info?.channel_id || entry.channelId || "", channel_title: info?.channel_title || entry.channel,
    channel_thumbnail: info?.avatar && prefix ? `${prefix}avatar/${entry.id}` : null,
    channel_subscriber_count: info?.channel_subscriber_count ?? null,
    duration: info?.duration || (progress.duration ? formatWatchTime(progress.duration) : null),
    watch_position: progress.position, watch_duration: progress.duration, watched: Number(progress.watched),
    published_at: published, published_at_approximate: 0,
    found_at: validDate(info?.found_at) ?? validDate(entry.finishedAt) ?? published ?? "",
    in_history: info?.in_history ?? 0, liked: info?.liked ?? null, views: info?.views ?? null, likes: null,
    status: info?.status ?? "inbox", bucket: info?.bucket ?? null, show_from: info?.show_from ?? null,
    tags: info?.tags ?? [], live_status: "none", is_short: info?.is_short ?? null, members_only: 0, is_private: 0,
  };
}

const lastPlayed = (entry: Entry) => entry.pending?.changedAt ?? entry.lastPlayedAt ?? 0;

function matchesTags(tags: Tag[], selected: number[], showAll: boolean) {
  const matches = (tag: Tag) => selected.includes(tag.id);
  if (selected.length && !tags.some(matches)) return false;
  if (showAll || tags.some(t => t.filter_only && matches(t))) return true;
  const inherited = tags.filter(t => t.source === "channel");
  return !tags.some(t => t.source !== "channel" && t.filter_only) && (!inherited.length || inherited.some(t => !t.filter_only));
}

export function savedFeedRows(saved: SavedVideo[], options: FeedOptions,
  { selectedTags = [], showAll = false, progress = [], progressAt = 0 }: {
    selectedTags?: number[]; showAll?: boolean; progress?: string[]; progressAt?: number;
  } = {}): FeedRows<SavedVideo> {
  const date = (v: SavedVideo) => parseAppTimestamp(feedDate(v, options.feedSort) || 0).getTime();
  const videos = saved.filter(v => v.status === "inbox" && (!v.watched || options.keepWatchedInFeed) && matchesTags(v.tags, selectedTags, showAll))
    .sort((a, b) => date(b) - date(a) || b.video_id.localeCompare(a.video_id));
  const queued = selectedTags.length ? [] : saved.filter(v => v.status === "queued" && !v.watched);
  // Keep the server's visit order until the phone has newer playback, not just a newer sync.
  const rank = (v: SavedVideo) => {
    const played = lastPlayed(v.entry);
    if (v.entry.pending || played > progressAt) return played;
    const i = progress.indexOf(v.video_id);
    return -(i < 0 ? progress.length : i) - 1;
  };
  // Match /in-progress, including unsynced phone visits that have no server history row yet.
  const inProgress = saved.filter(v => !v.watched && v.is_short !== 1 && v.status !== "archived" &&
    (v.status !== "queued" || options.scheduledProgressPlacement !== "scheduled") &&
    v.watch_duration != null && v.watch_duration > 30 && v.watch_position != null &&
    v.watch_position >= 3 && v.watch_position / v.watch_duration < 0.92)
    .sort((a, b) => rank(b) - rank(a)).slice(0, 20);
  return { videos, queued, inProgress };
}

export function offlinePage(path: string): Tab | undefined {
  if (Object.prototype.hasOwnProperty.call(destinations, path)) return path as Tab;
  if (/^\/channel\/[^/]+$/.test(path)) return "/";
  if (/^\/playlist\/[^/]+$/.test(path)) return "/followed-playlists";
}

export function offlineEntries(items: Entry[], catalog: Catalog, page: Tab, query: string, channel?: string, playlist?: string) {
  const text = query.trim().toLowerCase();
  const date = (e: Entry) => parseAppTimestamp(validDate(catalog[e.id]?.published_at) ?? validDate(e.finishedAt) ?? 0).getTime();
  const filtered = items.filter(e => {
    if (!e.bytes) return false;
    const info = catalog[e.id];
    if (channel && (info?.channel_id || e.channelId) !== channel) return false;
    if (text && !`${info?.title || e.title} ${info?.channel_title || e.channel}`.toLowerCase().includes(text)) return false;
    switch (page) {
      case "/history": return !!(e.pending || e.base.watched || e.base.position || info?.in_history);
      case "/watchlist": return info?.status === "queued" || !!info?.bucket;
      case "/liked": return info?.liked === 1;
      case "/bookmarks": return !!info?.bookmarks?.length;
      case "/followed-playlists": return info?.playlists?.some(p => !playlist || p.playlistId === playlist);
      default: return true;
    }
  });
  return filtered.sort((a, b) => page === "/history" ? lastPlayed(b) - lastPlayed(a) : date(b) - date(a));
}

// Some servers return [] on chapter extraction errors even with timestamped descriptions.
export function savedChapters(chapters?: VideoChapter[], description?: string): VideoChapter[] {
  const valid = chapters?.filter(c => c && typeof c.title === "string" && Number.isFinite(c.start) && c.start >= 0);
  if (valid?.length) return valid;
  const result: VideoChapter[] = [];
  for (const line of description?.split("\n") ?? []) {
    const match = line.match(/^\s*\[?((?:\d{1,3}:)?\d{1,2}:[0-5]\d)\]?\s+[-–—:]?\s*(\S.*)$/);
    if (!match) continue;
    const start = match[1].split(":").reduce((n, part) => n * 60 + Number(part), 0);
    if (result.length && start <= result[result.length - 1].start) continue;
    result.push({ start, title: match[2].trim() });
  }
  return result.length >= 2 && result[0].start === 0 ? result : [];
}