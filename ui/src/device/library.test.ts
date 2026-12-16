import { afterEach, expect, test } from "bun:test";
import { canWriteProgress, forgetSession, getEntry, setSession, syncLibrary, type Entry } from "./library";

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
});

test("a newer server rewind replaces a pending sample without a write", async () => {
  const { saved, writes } = setup(14000);
  await syncLibrary();
  expect(saved().base.position).toBe(8);
  expect(saved().pending).toBe(undefined);
  expect(writes).toEqual([]);
});

test("clock disagreement prevents automatic selection", async () => {
  const { saved, writes } = setup(5000, false);
  await syncLibrary();
  expect(saved().conflict?.position).toBe(8);
  expect(writes).toEqual([]);
});