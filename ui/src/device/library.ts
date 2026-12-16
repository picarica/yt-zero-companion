import { useSyncExternalStore } from "react";
import { api, type Profile, type Video } from "../api";
import { ApiError, http } from "../apiHttp";
import { img } from "../img";
import { deleteFile, readFile, saveFile, videoBlob } from "./media";
import { reconcile, samePosition, visitTime, type Checkpoint, type Sample } from "./reconcile";

export type Owner = { id: number; uuid: string; name: string };
export type Entry = {
  id: string;
  key: string;
  title: string;
  channel: string;
  thumbnail: string;
  artwork?: boolean;
  bytes?: number;
  error?: string;
  transfer?: string;
  base: Checkpoint;
  pending?: Sample;
  conflict?: Checkpoint;
  syncError?: string;
  visit?: boolean;
};

const ownerKey = "companion:owner";
const catalogKey = (uuid: string) => `companion:library:${uuid}`;
let owner: Owner | null = null;
let leaving = false;
let items: Entry[] = [];
let online = false;
let clockVerified = false;
let syncing = Promise.resolve();
const removing = new Set<string>();
let active: { key: string; abort: AbortController } | undefined;
const subscribers = new Set<() => void>();
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };
export const useLibrary = () => useSyncExternalStore(subscribe, () => items);
export const getEntry = (id: string) => items.find(entry => entry.id === id);
export const useEntry = (id: string) => useSyncExternalStore(subscribe, () => getEntry(id));
export const currentOwner = () => owner;
export const savedOwner = (): Owner | null => JSON.parse(localStorage.getItem(ownerKey) ?? "null");
export const fileSize = (n: number) => n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(2)} GB` : `${(n / 1024 ** 2).toFixed(1)} MB`;

function publish(next: Entry[], persist = true) {
  if (persist && owner) {
    localStorage.setItem(catalogKey(owner.uuid), JSON.stringify(next, (key, value) => key === "transfer" ? undefined : value));
  }
  items = next;
  for (const fn of subscribers) fn();
}

function update(key: string, patch: Partial<Entry>, persist = true) {
  if (items.some(e => e.key === key)) publish(items.map(e => e.key === key ? { ...e, ...patch } : e), persist);
}

export function setSession(next: Owner | null, connected: boolean, trustedClock = false) {
  if (leaving) return;
  const changed = owner?.uuid !== next?.uuid;
  const reconnected = connected && !online;
  if (!connected || changed) active?.abort.abort();
  online = connected;
  clockVerified = trustedClock;
  if (next) localStorage.setItem(ownerKey, JSON.stringify(next));
  else localStorage.removeItem(ownerKey);
  owner = next;
  if (changed) {
    publish(next ? JSON.parse(localStorage.getItem(catalogKey(next.uuid)) ?? "[]") : [], false);
  }
  if (connected && next) {
    void transferNext();
    void syncLibrary(changed || reconnected);
  }
}

export function forgetSession() { setSession(null, false); }

// Logout and successful switches reload the document. Ignore late responses until then.
export function leaveSession() {
  forgetSession();
  leaving = true;
}

export function canWriteProgress(id: string, uuid?: string) {
  return !leaving && owner?.uuid === uuid && !getEntry(id)?.pending;
}

export const checkpoint = (video: Video): Checkpoint => ({
  position: video.watch_position ?? null, duration: video.watch_duration ?? null,
  watched: video.watched === 1, observedAt: Date.now(),
});

export function enqueue(video: Video) {
  const id = video.video_id;
  if (!owner || !online || items.some(e => e.id === id) || !/^[\w-]+$/.test(id)) return;
  const entry: Entry = { id, key: `${owner.id}:${crypto.randomUUID()}`, title: video.title,
    channel: video.channel_title, thumbnail: img(video.thumbnail), base: checkpoint(video) };
  publish([entry, ...items]);
  void navigator.storage?.persist?.().catch(() => {});
  void transferNext();
}

export async function removeEntry(entry: Entry) {
  removing.add(entry.key);
  if (active?.key === entry.key) active.abort.abort();
  try {
    await Promise.all([deleteFile(entry.key), deleteFile(entry.key + ":image")]);
    publish(items.filter(e => e.key !== entry.key));
  } finally { removing.delete(entry.key); }
}

export function retry(entry: Entry) {
  update(entry.key, { error: undefined });
  void transferNext();
}

async function download(entry: Entry, signal: AbortSignal) {
  const { key, id, thumbnail } = entry;
  let state = await api.videoDownload(id);
  signal.throwIfAborted();
  if (!state.download || state.download.status === "error") {
    await api.requestDownload(id);
    signal.throwIfAborted();
    state = await api.videoDownload(id);
  }
  while (state.download?.status === "queued" || state.download?.status === "downloading") {
    signal.throwIfAborted();
    const percent = state.progress?.percent;
    update(key, { transfer: percent == null ? "Queued on server" : `Preparing on server · ${Math.floor(percent)}%` }, false);
    await new Promise(resolve => setTimeout(resolve, 4000));
    signal.throwIfAborted();
    state = await api.videoDownload(id);
  }
  signal.throwIfAborted();
  if (state.download?.status !== "done") throw new Error("Server download failed. Check Downloads on the server.");
  update(key, { transfer: "Saving to phone…" }, false);
  const response = await fetch(api.downloadFileUrl(encodeURIComponent(id)), { signal, redirect: "error", cache: "no-store" });
  let last = 0;
  const movie = await videoBlob(response, state.download.size_bytes, (bytes, total) => {
    if (Date.now() - last < 350) return;
    last = Date.now();
    update(key, { transfer: total ? `Saving · ${Math.floor(100 * bytes / total)}%` : fileSize(bytes) }, false);
  });
  signal.throwIfAborted();
  await saveFile(key, movie);
  update(key, { bytes: movie.size, transfer: undefined });
  if (!thumbnail.startsWith("/api/")) return;
  try {
    const image = await fetch(thumbnail, { signal, redirect: "error" });
    if (image.ok && image.headers.get("Content-Type")?.startsWith("image/")) {
      const blob = await image.blob();
      signal.throwIfAborted();
      await saveFile(key + ":image", blob);
      update(key, { artwork: true });
    }
  } catch { /* Artwork is optional. */ }
}

async function transferNext() {
  if (active || !online || !owner) return;
  const entry = [...items].reverse().find(e => !e.bytes && !e.error && !removing.has(e.key));
  if (!entry) return;
  const abort = new AbortController();
  active = { key: entry.key, abort };
  try {
    await download(entry, abort.signal);
  } catch (error) {
    if (!abort.signal.aborted && online) {
      const message = error instanceof ApiError && error.status === 409 ? "Enable server downloads for this profile, or check video availability."
        : error instanceof DOMException && error.name === "QuotaExceededError" ? "Storage full. Free space and retry."
        : error instanceof Error ? error.message : "Unable to save video.";
      update(entry.key, { error: message, transfer: undefined });
    } else update(entry.key, { transfer: undefined }, false);
  } finally {
    active = undefined;
    void transferNext();
  }
}

export async function playbackFile(entry: Entry) {
  const file = await readFile(entry.key);
  if (!file || file.size !== entry.bytes) {
    update(entry.key, { bytes: undefined, error: "File missing. Download again when online." });
    throw new Error("File missing");
  }
  return file;
}

export function sample(key: string, position: number, duration: number, ended = false, first = false) {
  const entry = items.find(e => e.key === key);
  if (!entry || !Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0) return;
  const pending = { position: Math.min(position, duration), duration, changedAt: Date.now(),
    watched: ended || entry.base.watched || !!entry.pending?.watched };
  update(key, { pending, visit: first || entry.visit, syncError: undefined });
}

// Mirror online playback on saved videos so a cold offline start has the last acknowledged position.
export function onlineSample(id: string, position: number, duration: number, accepted: boolean) {
  const entry = getEntry(id);
  if (!entry || entry.pending) return;
  if (!accepted) sample(entry.key, position, duration);
  else update(entry.key, { base: { ...entry.base, position, duration, observedAt: Date.now() } });
}

async function findVisit(id: string, server: Checkpoint) {
  // shortcut: bound history traffic; ask instead of scanning more than 600 recent videos.
  for (let page = 0; page < 10; page++) {
    const result = await http<{ videos: Video[]; has_more: boolean }>(`/history?page=${page}`, { cache: "no-store" });
    const video = result.videos.find(v => v.video_id === id);
    if (video) return samePosition(server, checkpoint(video)) ? visitTime(video.watched_at) : undefined;
    if (!result.has_more) break;
  }
}

type Choice = { key: string; side: "phone" | "server"; remote: Checkpoint; local: Sample };

async function syncOne(entry: Entry, choice?: Choice) {
  const { key, id, pending } = entry;
  const current = () => online && !removing.has(key) ? items.find(e => e.key === key) : undefined;
  const fresh = async () => checkpoint((await http<{ video: Video }>(`/videos/${encodeURIComponent(id)}`, { cache: "no-store" })).video);
  if (current() !== entry) return;
  let server = await fresh();
  if (current() !== entry) return;
  if (!pending) {
    update(key, { base: server, syncError: undefined });
    return;
  }
  let decision = reconcile(entry.base, pending, server);
  if (choice) {
    if (choice.local === pending && samePosition(choice.remote, server)) decision = choice.side;
    else if (!samePosition(pending, server)) decision = "ask";
  } else if (decision === "ask" && !entry.conflict && clockVerified) {
    const visit = await findVisit(id, server).catch(() => undefined);
    decision = reconcile(entry.base, pending, server, visit);
    if (decision !== "ask" && current() === entry) {
      const latest = await fresh();
      if (!samePosition(latest, server)) decision = "ask";
      server = latest;
    }
  }
  if (current() !== entry) return;
  if (decision === "ask") {
    update(key, { conflict: server, syncError: undefined });
    return;
  }
  let base = server;
  if (decision === "phone") {
    const { position, duration, watched } = pending;
    await api.saveProgress(id, position, duration);
    if (!current()) return;
    base = { position, duration, watched: server.watched, observedAt: Date.now() };
    update(key, { base, conflict: undefined });
    if (watched && !server.watched) {
      await api.complete(id);
      base = { ...base, watched: true };
    } else if (entry.visit) await api.watch(id);
    // Both /watch and /complete can add a history row after /progress returns.
    base = { ...base, observedAt: Date.now() };
  }
  const latest = current();
  if (latest) update(key, { base, conflict: undefined, syncError: undefined,
    ...(latest.pending === pending ? { pending: undefined, visit: undefined } : { visit: false }) });
}

async function syncBatch(refresh: boolean, choice?: Choice) {
  if (!online || !owner) return;
  const profile = owner.uuid;
  const work = items.filter(e => choice ? e.key === choice.key : !e.conflict && (e.pending || (refresh && e.bytes)));
  if (!work.length) return;
  try {
    const result = await http<{ profiles: Profile[]; active_id: number }>("/profiles", { cache: "no-store" });
    if (!online || owner?.uuid !== profile) return;
    if (result.profiles.find(p => p.id === result.active_id && p.uuid === profile)?.is_child !== false) {
      forgetSession();
      window.location.reload();
      return;
    }
    for (const entry of work.sort((a, b) => Number(!!b.pending) - Number(!!a.pending))) {
      if (!online || owner?.uuid !== profile) break;
      try { await syncOne(entry, choice); }
      catch { update(entry.key, { syncError: "Could not sync. Will retry." }); }
    }
  } catch { /* Re-check identity before retrying on the next sync. */ }
}

export function syncLibrary(refresh = false, choice?: Choice) {
  // Don't drop a pause or manual choice just because a refresh is in flight.
  syncing = syncing.then(() => syncBatch(refresh, choice));
  return syncing;
}