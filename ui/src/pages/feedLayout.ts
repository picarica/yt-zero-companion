import type { AppSettings, Bucket, Video } from "../api";
import { parseAppTimestamp } from "../dateTime";
import { normalizeScheduledProgressPlacement } from "../../../shared/scheduledProgressPlacement";
import { groupFeedByDay } from "./feedDayGroups";

export type FeedOptions = {
  feedSort: "published" | "arrival";
  keepWatchedInFeed: boolean;
  feedDayDividers: boolean;
  scheduledProgressPlacement: ReturnType<typeof normalizeScheduledProgressPlacement>;
  showTopChannels: boolean;
};

export function feedOptions(settings: Partial<AppSettings> | null): FeedOptions {
  return {
    feedSort: settings?.feed_sort === "arrival" ? "arrival" : "published",
    keepWatchedInFeed: settings?.keep_watched_in_feed === "1",
    feedDayDividers: settings?.feed_day_dividers === "1",
    scheduledProgressPlacement: normalizeScheduledProgressPlacement(settings?.scheduled_progress_placement),
    showTopChannels: settings?.show_top_channels !== "0",
  };
}

export type FeedRows<T> = { videos: T[]; inProgress: T[]; queued: T[] };
const BUCKET_ORDER: Bucket[] = ["today", "tonight", "tomorrow", "tomorrow_evening", "weekend"];

export function feedDate(video: Pick<Video, "found_at" | "published_at">, sort: FeedOptions["feedSort"]) {
  return sort === "arrival" ? video.found_at || video.published_at : video.published_at || video.found_at;
}

export function feedLayout<T extends Video>(
  { videos, inProgress, queued }: FeedRows<T>, options: FeedOptions, now: Date, timeZone: string,
) {
  const startedIds = options.scheduledProgressPlacement === "continue" ? new Set(inProgress.map(v => v.video_id)) : null;
  const scheduled = queued
    .filter(v => v.bucket && (!v.show_from || parseAppTimestamp(v.show_from) <= now) && !startedIds?.has(v.video_id))
    .sort((a, b) => {
      const bucketDiff = BUCKET_ORDER.indexOf(a.bucket!) - BUCKET_ORDER.indexOf(b.bucket!);
      return bucketDiff || parseAppTimestamp(a.show_from ?? 0).getTime() - parseAppTimestamp(b.show_from ?? 0).getTime();
    });

  // Chronological profiles keep partials in the grid unless they're outside the loaded feed.
  const feedIds = new Set(videos.map(v => v.video_id));
  const continuing = options.keepWatchedInFeed ? inProgress.filter(v => !feedIds.has(v.video_id)) : inProgress;
  const lifted = new Set(continuing.map(v => v.video_id));
  const grid = videos.filter(v => !lifted.has(v.video_id));
  const days = options.feedDayDividers
    ? groupFeedByDay(grid, v => feedDate(v, options.feedSort), now, timeZone)
    : null;
  return { continuing, scheduled, grid, days };
}