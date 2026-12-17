import type { AppSettings } from "../api";
import { feedOptions } from "../pages/feedLayout";

type Snapshot = {
  settings?: Partial<AppSettings>;
  channels?: string[];
  hiddenTags?: number[];
  progress?: string[];
  progressAt?: number;
};

function read(uuid: string): Snapshot {
  try { return JSON.parse(localStorage.getItem(`companion:feed:${uuid}`) ?? "{}") ?? {}; }
  catch { return {}; }
}

export function rememberFeed(uuid: string, patch: Snapshot) {
  try { localStorage.setItem(`companion:feed:${uuid}`, JSON.stringify({ ...read(uuid), ...patch })); }
  catch { /* Optional, unlike the library's progress checkpoints. */ }
}

export function saveFeedPreferences(uuid: string, settings: AppSettings) {
  const { feed_sort, feed_day_dividers, keep_watched_in_feed, scheduled_progress_placement, show_top_channels, grid_size } = settings;
  rememberFeed(uuid, { settings: { feed_sort, feed_day_dividers, keep_watched_in_feed, scheduled_progress_placement, show_top_channels, grid_size } });
}

export function savedFeedPreferences(uuid?: string) {
  const { settings, channels, hiddenTags, progress, progressAt } = uuid ? read(uuid) : {};
  return {
    options: feedOptions({ feed_day_dividers: "1", ...settings }), cardSize: settings?.grid_size,
    channels: Array.isArray(channels) ? channels : undefined,
    hiddenTags: new Set(Array.isArray(hiddenTags) ? hiddenTags : []),
    progress: Array.isArray(progress) ? progress : [], progressAt: Number(progressAt) || 0,
  };
}