import { expect, test } from "bun:test";
import { offlineEntries, offlinePage, savedChapters, savedFeedRows, savedVideo, type Catalog, type Summary } from "./offlineCatalog";
import { feedLayout, feedOptions, type FeedOptions } from "../pages/feedLayout";
import { destinations, type Tab } from "./preferences";
import { isInitialSeek, playbackHandoff, playbackOwner } from "./transport";
import type { Entry } from "./library";
import { activeSponsorSkip, savedSponsorSegments } from "../sponsorblock";
import type { SponsorSegment } from "../api";

const file: Entry = { id: "old", title: "Legacy copy", channel: "Science", channelId: "s", key: "legacy", thumbnail: "", bytes: 42,
  base: { observedAt: 1, position: 15, duration: 30, watched: false } };
const items = [file, { ...file, native: true, id: "saving", bytes: undefined }, { ...file, native: true, id: "new", channelId: "n", base: { ...file.base, position: null } }];
const catalog: Catalog = { new: { title: "New video", published_at: "2026-03-15 01:02:03", status: "queued", liked: 1 } };

test("the paused handoff seek is not an edit, even when the stream acknowledged the full duration", () => {
  expect(isInitialSeek(60.726, 60.726, 65)).toBe(true);
  expect(isInitialSeek(19, 60.726, 65)).toBe(false);
  expect(isInitialSeek(65, 60.726, 65)).toBe(false);
  expect(isInitialSeek(19, undefined, 19)).toBe(true);
});

test("all configured tabs keep their routes offline, including Feed, plus local channel and playlist pages", () => {
  for (const tab of Object.keys(destinations) as Tab[]) expect(offlinePage(tab)).toBe(tab);
  expect(offlinePage("/channel/n")).toBe("/");
  expect(offlinePage("/playlist/p")).toBe("/followed-playlists");
  expect(offlinePage("/unavailable")).toBe(undefined);
});

test("offline feed, channel, scheduled, search, likes and history exclude partial transfers and preserve legacy copies", () => {
  const ids = (page: Tab, query = "", channel?: string) => offlineEntries(items, catalog, page, query, channel).map(e => e.id);
  expect(ids("/")).toEqual(["new", "old"]);
  expect(ids("/", "", "s")).toEqual(["old"]);
  expect(ids("/search", " NEW ")).toEqual(["new"]);
  expect(ids("/watchlist")).toEqual(["new"]);
  expect(ids("/liked")).toEqual(["new"]);
  expect(ids("/history")).toEqual(["old"]);
  expect(ids("/bookmarks")).toEqual([]);
});

test("prefer extracted chapters; an ordered description timeline is a fallback, not arbitrary timestamps", () => {
  const text = "Intro text\n00:00 - Opening\n[00:17] Topic\n00:13 duplicate\n1:10:01 Ending";
  expect(savedChapters([], text)).toEqual([{ title: "Opening", start: 0 }, { title: "Topic", start: 17 }, { title: "Ending", start: 4201 }]);
  expect(savedChapters([{ title: "Real chapter", start: 2 }], text)).toEqual([{ title: "Real chapter", start: 2 }]);
  expect(savedChapters([], "12:34 Episode\n14:30 Outro")).toEqual([]);
});

const now = new Date("2026-12-16T12:00:00Z");
const video = (id: string, info: Summary = {}, position = 0, duration = 100) =>
  savedVideo({ ...file, id, base: { ...file.base, position, duration } }, info);
const layout = (saved: ReturnType<typeof video>[], patch: Partial<FeedOptions> = {}) => {
  const options = { ...feedOptions({ feed_day_dividers: "1" }), ...patch };
  return feedLayout(savedFeedRows(saved, options), options, now, "Europe/Bratislava");
};
const ids = (videos: ReturnType<typeof video>[]) => videos.map(v => v.video_id);

test("the saved Feed groups by the selected timestamp and the server calendar, not download order", () => {
  const today = "2026-12-15 23:30:00", yesterday = "2026-12-15 17:00:00", old = "2026-12-01 01:00:00";
  const saved = [video("older", { published_at: old, found_at: today }), video("late", { published_at: today, found_at: yesterday }),
    video("previous", { published_at: yesterday, found_at: old }), video("legacy", { published_at: "bad" })];
  const groups = (feedSort: FeedOptions["feedSort"]) => layout(saved, { feedSort }).days?.map(g => [g.label.kind, ...ids(g.items)]);
  expect(groups("published")).toEqual([["today", "late"], ["yesterday", "previous"], ["earlier", "older", "legacy"]]);
  expect(groups("arrival")).toEqual([["today", "older"], ["yesterday", "late"], ["earlier", "previous", "legacy"]]);
  expect(layout(saved, { feedDayDividers: false }).days).toBe(null);
});

test("local progress takes priority, lifts partials once, and never lifts completed videos or Shorts", () => {
  const pending = { position: 15, duration: 100, changedAt: 5500, watched: false };
  const saved = [video("remote", {}, 3), video("start", {}, 2.9), video("end", {}, 92), video("brief", {}, 8, 30),
    video("short", { is_short: 1 }, 8), video("archived", { status: "archived" }, 8),
    savedVideo({ ...file, id: "local", pending, conflict: file.base }),
    savedVideo({ ...file, id: "finished", pending: { ...pending, watched: true } })];
  const { continuing, grid } = layout(saved);
  expect(ids(continuing)).toEqual(["local", "remote"]);
  expect(continuing[0].watch_position).toBe(15);
  expect(ids(grid).sort()).toEqual(["brief", "end", "short", "start"]);
  const chronological = layout(saved, { keepWatchedInFeed: true });
  expect(ids(chronological.continuing)).toEqual(["local", "remote"]);
  expect(ids(chronological.grid).includes("finished")).toBe(true);
  expect(ids(chronological.grid).includes("local")).toBe(false);
});

test("loading more grid pages cannot shrink Continue watching to just the latest video", () => {
  const inProgress = [video("latest", {}, 12), video("second", {}, 30), video("third", {}, 6)];
  const options = feedOptions({ keep_watched_in_feed: "1" });
  for (const videos of [[], inProgress.slice(1), inProgress]) {
    const rows = { videos: [...videos, video("new")], inProgress, queued: [] };
    const { continuing, grid } = feedLayout(rows, options, now, "UTC");
    expect(ids(continuing)).toEqual(["latest", "second", "third"]);
    expect(ids(grid)).toEqual(["new"]);
  }
});

test("scheduled shelf uses the same unlock time and placement settings as online", () => {
  const queued = { status: "queued", bucket: "today" } as const;
  const saved = [video("later", { ...queued, show_from: "2026-12-16 12:00:01" }),
    video("due", { ...queued, show_from: "2026-12-16 12:00:00" }, 15)];
  for (const scheduledProgressPlacement of ["scheduled", "both", "continue"] as const) {
    const { grid, scheduled, continuing } = layout(saved, { scheduledProgressPlacement });
    expect(grid.length).toBe(0);
    expect(ids(scheduled)).toEqual(scheduledProgressPlacement === "continue" ? [] : ["due"]);
    expect(ids(continuing)).toEqual(scheduledProgressPlacement === "scheduled" ? [] : ["due"]);
  }
});

test("server shelf order survives a sync but a newer local sample goes first", () => {
  const saved = [video("older", {}, 8), video("latest", {}, 7), video("phone", {}, 11)];
  const order = { progress: ["latest", "older", "phone"], progressAt: 100 };
  const shelf = () => ids(savedFeedRows(saved, feedOptions(null), order).inProgress);
  saved[0].entry.lastPlayedAt = 90;
  expect(shelf()).toEqual(["latest", "older", "phone"]);
  saved[2].entry.pending = { changedAt: 101, position: 11, duration: 100, watched: false };
  expect(shelf()).toEqual(["phone", "latest", "older"]);
});

test("shared tag controls filter the saved inbox and Show all exposes filter-only videos", () => {
  const tag = { id: 2, name: "Science", color: "#fff", filter_only: 1 };
  const saved = [video("tagged", { tags: [tag] }), video("plain")];
  const grid = (selectedTags: number[], showAll = false) => ids(savedFeedRows(saved, feedOptions(null), { selectedTags, showAll }).videos);
  expect(grid([])).toEqual(["plain"]);
  expect(grid([1])).toEqual([]);
  expect(grid([1, 2])).toEqual(["tagged"]);
  expect(grid([], true).sort()).toEqual(["plain", "tagged"]);
});

test("saved skips reject malformed or stale ranges, respect individual switches and share the server end tolerance", () => {
  const skip: SponsorSegment = { UUID: "a", actionType: "skip", category: "sponsor", segment: [10, 20], videoDuration: 65 };
  const rows = [skip, { ...skip, segment: [-1, 2] }, { ...skip, segment: [30, 75] }, { ...skip, actionType: "mute" },
    { ...skip, videoDuration: 60 }, { ...skip, segment: null }] as SponsorSegment[];
  expect(savedSponsorSegments("id", rows, 0)).toEqual([]);
  const valid = savedSponsorSegments("id", rows, 65);
  expect(valid).toEqual([skip]);
  expect(activeSponsorSkip(valid, 10, new Set())).toEqual(skip);
  expect(activeSponsorSkip(valid, 19.8, new Set())).toBe(undefined);
  expect(activeSponsorSkip(valid, 12, new Set(["a"]))).toBe(undefined);
});

test("an overlapping player is stopped before its replacement and stale unmount cannot release the new owner", () => {
  const claim = playbackOwner();
  const stopped: string[] = [];
  const first = claim(() => stopped.push("video"));
  claim(() => stopped.push("audio"));
  expect(stopped).toEqual(["video"]);
  first();
  const last = claim(() => stopped.push("phone"));
  last();
  claim(() => stopped.push("server"));
  expect(stopped).toEqual(["video", "audio"]);
});

test("switching to a phone copy uses the live position and preserves paused audio, not a stale player", () => {
  const media = { isConnected: true, readyState: 4, tagName: "VIDEO", duration: 65, currentTime: 16.25, paused: false } as HTMLMediaElement;
  expect(playbackHandoff(media)).toEqual({ start: 16.25, audio: false, autoplay: true });
  expect(playbackHandoff({ ...media, tagName: "AUDIO", paused: true })).toEqual({ start: 16.25, audio: true, autoplay: false });
  for (const patch of [{ isConnected: false }, { readyState: 0 }, { duration: Infinity }, { currentTime: NaN }, { currentTime: 66 }]) {
    expect(playbackHandoff({ ...media, ...patch })).toBe(undefined);
  }
});

test("a connection change at the end of a stream must not autoplay the phone copy again", () => {
  const media = { isConnected: true, readyState: 4, tagName: "VIDEO", duration: 65, currentTime: 65, ended: true } as HTMLMediaElement;
  expect(playbackHandoff(media)).toEqual({ start: 0, audio: false, autoplay: false });
  expect(playbackHandoff({ ...media, ended: false, currentTime: 64.8, paused: true }))
    .toEqual({ start: 64.8, audio: false, autoplay: false });
});