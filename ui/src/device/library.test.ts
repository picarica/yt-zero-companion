import { afterEach, expect, test } from "bun:test";
import { canWriteProgress, forgetSession, getEntry, setSession, syncLibrary, type Entry } from "./library";
import { rememberFeed, saveFeedPreferences, savedFeedPreferences } from "./feedSnapshot";
import type { AppSettings } from "../api";

const realFetch = globalThis.fetch;
const realStorage = globalThis.localStorage;
const owner = { id: 1, uuid: "profile-a", name: "A" };
const key = `companion:library:${owner.uuid}`;

afterEach(() => {
  forgetSession();
  globalThis.fetch = realFetch;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: realStorage });
});

function setup(visit: number, clockVerified = true) {
  const base = { observedAt: 1500, position: 21, duration: 65, watched: false };
  const pending = { changedAt: 9000, position: 39, duration: 65, watched: false };
  const data = new Map([[key, JSON.stringify([{ key: "file", id: "film", bytes: 42, base, pending, visit: true }])]]);
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (k: string) => data.get(k), setItem: (k: string, v: string) => data.set(k, v), removeItem: (k: string) => data.delete(k),
  } });
  const video = { video_id: "film", watch_position: 8, watch_duration: 65 };
  const writes: string[] = [];
  const reads: RequestInit[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input);
    if (init.method) {
      writes.push(path);
      if (path.endsWith("/progress")) video.watch_position = JSON.parse(String(init.body)).position;
      return Response.json({ ok: true });
    }
    reads.push(init);
    if (path === "/api/profiles") return Response.json({ active_id: 1, profiles: [{ ...owner, is_child: false }] });
    if (path === "/api/history?page=0") return Response.json({ videos: [{ ...video, watched_at: new Date(visit).toISOString() }] });
    if (path === "/api/videos/film") return Response.json({ video });
    throw new Error(path);
  }) as typeof fetch;
  setSession(owner, true, clockVerified);
  return { video, writes, reads, saved: (): Entry => JSON.parse(data.get(key)!)[0] };
}

test("previous phone visit cannot date a server-only seek; confirmation is revalidated", async () => {
  const { video, writes, reads, saved } = setup(2000);
  await syncLibrary();
  const entry = getEntry("film")!;
  expect(entry.pending?.position).toBe(39);
  expect(entry.conflict?.position).toBe(8);
  expect(entry.base.position).toBe(21);
  expect(canWriteProgress("film", owner.uuid)).toBe(false);
  expect(writes).toEqual([]);
  expect(reads.every(r => r.cache === "no-store")).toBe(true);
  video.watch_position = 12;
  await syncLibrary(false, { key: entry.key, local: entry.pending!, remote: entry.conflict!, side: "phone" });
  expect(writes).toEqual([]);
  expect(saved().conflict?.position).toBe(12);
  expect(saved().pending?.position).toBe(39);
  const updated = getEntry("film")!;
  await syncLibrary(false, { key: updated.key, local: updated.pending!, remote: updated.conflict!, side: "phone" });
  expect(video.watch_position).toBe(39);
  expect(saved().pending).toBe(undefined);
});

test("switching profiles or signing out blocks queued writes and hides the old library", async () => {
  const { writes } = setup(5000);
  setSession({ id: 2, uuid: "profile-b", name: "B" }, false);
  await syncLibrary();
  expect(writes).toEqual([]);
  expect(getEntry("film")).toBe(undefined);
  expect(canWriteProgress("film", owner.uuid)).toBe(false);
  forgetSession();
  expect(canWriteProgress("film", "profile-b")).toBe(false);
});

test("a verified newer offline sample syncs once, including a history visit", async () => {
  const { video, writes, saved } = setup(5000);
  await syncLibrary();
  expect(writes).toEqual(["/api/videos/film/progress", "/api/videos/film/watch"]);
  expect(video.watch_position).toBe(39);
  expect(saved().pending).toBe(undefined);
  expect(saved().base.position).toBe(39);
  expect(saved().lastPlayedAt).toBe(9000);
  await syncLibrary(true);
  expect(saved().lastPlayedAt).toBe(9000);
});

test("a newer server rewind replaces a pending sample without a write", async () => {
  const { saved, writes } = setup(14000);
  await syncLibrary();
  expect(saved().base.position).toBe(8);
  expect(saved().lastPlayedAt).toBe(undefined);
  expect(saved().pending).toBe(undefined);
  expect(writes).toEqual([]);
});

test("clock disagreement prevents automatic selection", async () => {
  const { saved, writes } = setup(5000, false);
  await syncLibrary();
  expect(saved().conflict?.position).toBe(8);
  expect(writes).toEqual([]);
});

test("offline feed restores per-profile layout even if the order snapshot arrives first", () => {
  const storage = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value), removeItem: (key: string) => storage.delete(key),
  } });
  rememberFeed(owner.uuid, { channels: ["a", "b"], progress: ["film"] });
  saveFeedPreferences(owner.uuid, { feed_day_dividers: "0", feed_sort: "arrival", grid_size: "280", keep_watched_in_feed: "1",
    scheduled_progress_placement: "both", show_top_channels: "0" } as AppSettings);
  const saved = savedFeedPreferences(owner.uuid);
  expect(saved.channels).toEqual(["a", "b"]);
  expect(saved.progress).toEqual(["film"]);
  expect(saved.options).toEqual({ feedDayDividers: false, feedSort: "arrival", keepWatchedInFeed: true,
    scheduledProgressPlacement: "both", showTopChannels: false });
  expect(saved.cardSize).toBe("280");
  expect(savedFeedPreferences("profile-b").progress).toEqual([]);
  expect(savedFeedPreferences("profile-b").options.feedDayDividers).toBe(true);
});