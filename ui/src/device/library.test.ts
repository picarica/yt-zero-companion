import { afterEach, expect, test } from "bun:test";
import { canWriteProgress, completePlayback, forgetSession, getEntry, mergeMirror, onlineSample, prepareServerPlayback, sample, setSession, syncLibrary, trackStream, type Entry } from "./library";
import { shouldApplyServerPosition } from "./transport";
import { rememberFeed, saveFeedPreferences, savedFeedPreferences } from "./feedSnapshot";
import type { AppSettings, Video } from "../api";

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
  const video = { video_id: "film", watch_position: 8, watch_duration: 65, watched: 0 };
  const writes: string[] = [];
  const reads: RequestInit[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const path = String(input);
    if (init.method) {
      writes.push(path);
      if (path.endsWith("/progress")) video.watch_position = JSON.parse(String(init.body)).position;
      if (path.endsWith("/complete")) video.watched = 1;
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

test("switching to the server flushes the latest pause, not the last rendered position", async () => {
  const { video } = setup(5000);
  await syncLibrary();
  const entry = getEntry("film")!;
  sample(entry.key, 41.5, 65);
  const saved = await prepareServerPlayback(entry);
  expect(saved?.base.position).toBe(41.5);
  expect(saved?.pending).toBe(undefined);
  expect(video.watch_position).toBe(41.5);
  setSession(owner, false);
  expect(await prepareServerPlayback(entry)).toBe(undefined);
});

test("a failed sync or conflicting edit keeps playback on the phone", async () => {
  const { video, writes } = setup(5000);
  await syncLibrary();
  const entry = getEntry("film")!;
  sample(entry.key, 31, 65);
  const fetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({}, { status: 503 })) as typeof fetch;
  expect(await prepareServerPlayback(entry)).toBe(undefined);
  expect(getEntry("film")?.pending?.position).toBe(31);
  globalThis.fetch = fetch;
  writes.length = 0;
  video.watch_position = 18;
  expect(await prepareServerPlayback(entry)).toBe(undefined);
  expect(getEntry("film")?.conflict?.position).toBe(18);
  expect(writes).toEqual([]);
});

test("a late stream acknowledgment cannot pause or rewind phone playback, but a new server seek can", async () => {
  const { video } = setup(5000);
  await syncLibrary();
  onlineSample("film", 38, 65, true);
  expect(shouldApplyServerPosition(getEntry("film")!, 39)).toBe(false);
  video.watch_position = 18;
  await syncLibrary(true);
  expect(shouldApplyServerPosition(getEntry("film")!, 38)).toBe(true);
});

test("an interrupted progress reply does not turn our own saved position into a conflict", async () => {
  const { video, saved } = setup(5000);
  await syncLibrary();
  const fetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const response = await fetch(input, init);
    if (String(input).endsWith("/progress")) {
      setSession(owner, false);
      throw new TypeError("reply lost");
    }
    return response;
  }) as typeof fetch;
  sample("file", 27.613938, 65);
  await syncLibrary();
  expect(video.watch_position).toBe(27.613938);
  sample("file", 52.458996, 65);
  globalThis.fetch = fetch;
  setSession(owner, true, false);
  await syncLibrary();
  expect(saved().conflict).toBe(undefined);
  expect(saved().pending).toBe(undefined);
  expect(video.watch_position).toBe(52.458996);
});

test("a different position after a lost reply is still a real conflict", async () => {
  const { video, writes, saved } = setup(5000);
  await syncLibrary();
  const fetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).endsWith("/progress")) throw new TypeError("offline");
    return fetch(input, init);
  }) as typeof fetch;
  sample("file", 27.613938, 65);
  await syncLibrary();
  setSession(owner, false);
  sample("file", 52.458996, 65);
  video.watch_position = 27.614;
  globalThis.fetch = fetch;
  writes.length = 0;
  setSession(owner, true, false);
  await syncLibrary();
  expect(saved().conflict?.position).toBe(27.614);
  expect(saved().pending?.position).toBe(52.458996);
  expect(writes).toEqual([]);
});

test("stream completion and position acknowledgments can arrive in either order before an offline rewind", async () => {
  const { video, writes, saved } = setup(5000);
  await syncLibrary();
  const completion = completePlayback("film");
  onlineSample("film", 65, 65, true);
  await completion;
  expect(saved().base.watched).toBe(true);
  expect(saved().base.position).toBe(65);
  onlineSample("film", 60.726, 65, true);
  video.watch_position = 60.726;
  setSession(owner, false);
  sample("file", 19, 65);
  expect(saved().pending?.watched).toBe(true);
  writes.length = 0;
  setSession(owner, true);
  await syncLibrary();
  expect(saved().conflict).toBe(undefined);
  expect(saved().pending).toBe(undefined);
  expect(video.watch_position).toBe(19);
  expect(writes).toEqual(["/api/videos/film/progress"]);
});

test("a delayed completion marks a new phone sample watched without replacing its position", async () => {
  const { saved } = setup(5000);
  await syncLibrary();
  const completion = completePlayback("film");
  sample("file", 19, 65);
  await completion;
  expect(saved().base.position).toBe(39);
  expect(saved().pending?.position).toBe(19);
  expect(saved().pending?.watched).toBe(true);
});

test("failed or previous-profile completions do not mark a copy watched", async () => {
  const { saved } = setup(5000);
  await syncLibrary();
  const fetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ error: "offline" }, { status: 503 })) as typeof fetch;
  expect(await completePlayback("film").then(() => false, () => true)).toBe(true);
  expect(saved().base.watched).toBe(false);
  globalThis.fetch = fetch;
  const completion = completePlayback("film");
  const other = { ...owner, id: 2, uuid: "profile-b" };
  localStorage.setItem(`companion:library:${other.uuid}`, JSON.stringify([saved()]));
  setSession(other, false);
  await completion;
  expect(getEntry("film")!.base.watched).toBe(false);
});

test("delayed Android discovery uses the active stream's newer watched checkpoint only for that session", async () => {
  const { saved } = setup(5000);
  await syncLibrary();
  const file = { ...saved(), id: "late", native: true, base: { observedAt: 1, position: 11, duration: 65, watched: false } };
  const stop = trackStream({ video_id: file.id, watched: 1, watch_position: 65, watch_duration: 65 } as Video);
  onlineSample(file.id, 6.306, 65, true);
  const [discovered] = mergeMirror([], [file], owner.uuid);
  expect(discovered.base.watched).toBe(true);
  expect(discovered.base.position).toBe(6.306);
  const pending = { position: 19, duration: 65, watched: false, changedAt: 2000 };
  const [queued] = mergeMirror([{ ...file, bytes: undefined, pending }], [file], owner.uuid);
  expect(queued.base).toBe(file.base);
  expect(queued.pending).toBe(pending);
  stop();
  expect(mergeMirror([], [file], owner.uuid)[0].base).toBe(file.base);
});

test("a genuine remote edit after stream completion still requires a choice", async () => {
  const { video, writes, saved } = setup(5000);
  await syncLibrary();
  onlineSample("film", 65, 65, true);
  await completePlayback("film");
  sample("file", 60.614, 65);
  video.watch_position = 62;
  writes.length = 0;
  await syncLibrary();
  expect(saved().conflict?.position).toBe(62);
  expect(saved().pending?.position).toBe(60.614);
  expect(writes).toEqual([]);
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