import { afterEach, expect, test } from "bun:test";
import type { Video } from "../api";
import { defaults, watchedCleanupHours } from "./preferences";
import { expiredCopies, type Candidate } from "./watchedCleanup";

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });
const settings = { keep_downloads: 0, delete_watched: 1, keep_liked: 1, delete_watched_hours: 24 };
const now = Date.UTC(2026, 11, 16, 12);
const due = "2026-12-15 12:00:00";
const recent = "2026-12-15 12:00:01";
const copy = (id: string, patch: Partial<Video> = {}): Candidate => ({
  entry: { id, key: id, title: id, channel: "", thumbnail: "", native: true, bytes: 42, manual: id === "manual",
    base: { watched: true, position: null, duration: null, observedAt: now } },
  video: { video_id: id, watched: 1, in_history: 1, liked: null, download_status: "done",
    download_pinned: 0, download_playlist_protected: 0, ...patch } as Video,
});

function server(copies: Candidate[], pages: Record<string, string>[], policy = settings) {
  const reads: string[] = [];
  const removed: { video_id: string; finished_at: string }[] = [];
  const downloads = copies.filter(c => c.video.download_status).map(({ entry }) => ({
    user_id: 1, video_id: entry.id, status: "done", pinned: 0, playlist_protected: 0, finished_at: due,
  }));
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method || init?.cache !== "no-store") throw new Error("Cleanup must only make fresh reads");
    reads.push(path);
    if (path === "/api/downloads/config") return Response.json({ settings: policy });
    if (path === "/api/downloads") return Response.json({ scope: "mine", downloads });
    if (path === "/api/downloads/removed") return Response.json({ items: removed });
    const page = Number(path.split("/api/history?page=")[1]);
    const videos = Object.entries(pages[page]).map(([video_id, watched_at]) => ({ video_id, watched_at, watched: 1 }));
    return Response.json({ videos, page, has_more: page + 1 < pages.length });
  }) as typeof fetch;
  return { downloads, reads, removed };
}

test("server policy governs the grace period, protections and custom delay", () => {
  const phone = { ...defaults, useServerCleanup: false, cleanupHours: 48 };
  expect(watchedCleanupHours(settings, defaults)).toBe(24);
  expect(watchedCleanupHours(settings, phone)).toBe(48);
  for (const patch of [{ keep_downloads: 1 }, { delete_watched: 0 }, { keep_liked: 2 }]) {
    expect(watchedCleanupHours({ ...settings, ...patch }, defaults)).toBe(0);
    expect(watchedCleanupHours({ ...settings, ...patch }, phone)).toBe(0);
  }
  expect(watchedCleanupHours({}, defaults)).toBe(0);
  expect(watchedCleanupHours({ ...settings, delete_watched_hours: "24" }, defaults)).toBe(0);
});

test("latest history sets the boundary for manual and automatic copies; a rewatch restarts it", async () => {
  const copies = [copy("manual"), copy("auto"), copy("rewatched"), copy("bad"), copy("missing")];
  const { reads } = server(copies, [{ rewatched: recent, manual: due }, { auto: due, bad: "invalid" }]);
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual(copies.slice(0, 2));
  expect(reads).toEqual(["/api/downloads/config", "/api/downloads", "/api/history?page=0", "/api/history?page=1"]);
  expect(await expiredCopies(copies, 1, defaults, now - 1)).toEqual([]);
});

test("bulk watches without history use finish time, even if the server file is already gone", async () => {
  const copies = [copy("bulk", { in_history: 0 }), copy("gone", { in_history: 0, download_status: null }), copy("partial", { watched: null })];
  copies[1].entry.finishedAt = due;
  const { reads } = server(copies, []);
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual(copies.slice(0, 2));
  expect(reads).toEqual(["/api/downloads/config", "/api/downloads"]);
});

test("removed download dates only fill missing finish times for confirmed bulk marks on older copies", async () => {
  const gone = { in_history: 0, download_status: null };
  const copies = [copy("legacy", gone), copy("unknown", gone), copy("unwatched", { ...gone, watched: null }), copy("newer", gone)];
  const { removed } = server(copies, []);
  removed.push({ video_id: "legacy", finished_at: due }, { video_id: "unwatched", finished_at: due }, { video_id: "newer", finished_at: recent });
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual([copies[0]]);
});

test("an inconsistent history page is not evidence for deletion", async () => {
  const copies = [copy("manual")];
  server(copies, []);
  const fetchPage = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => String(input).includes("/history?")
    ? Response.json({ page: 2, has_more: true, videos: [{ video_id: "manual", watched: 1, watched_at: due }] })
    : fetchPage(input, init)) as typeof fetch;
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual([]);
});

test("liked protection, both playlist types, wrong owners and Never block removal", async () => {
  const copies = [copy("liked", { liked: 1 }), copy("personal", { download_playlist_protected: 1 }), copy("followed")];
  const pages = [{ liked: due, personal: due, followed: due }];
  const { downloads, reads } = server(copies, pages);
  downloads[2].playlist_protected = 1;
  expect(await expiredCopies(copies, 1, { ...defaults, useServerCleanup: false }, now)).toEqual([]);
  expect(reads).toEqual([]);
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual([]);
  server(copies, pages, { ...settings, keep_liked: 0 }).downloads[2].playlist_protected = 1;
  expect(await expiredCopies(copies, 2, defaults, now)).toEqual([]);
  expect(await expiredCopies(copies, 1, defaults, now)).toEqual([copies[0]]);
});