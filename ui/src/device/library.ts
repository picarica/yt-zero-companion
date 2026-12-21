import { useSyncExternalStore } from "react";
import { api, type Profile, type Video } from "../api";
import { ApiError, http } from "../apiHttp";
import { img } from "../img";
import { deleteFile, readFile, saveFile, videoBlob } from "./media";
import { reconcile, samePosition, visitTime, type Checkpoint, type Position, type Sample } from "./reconcile";
import { available, listen, mediaUrl, send } from "./native";
import { preferences, selectPreferences, subscribePreferences } from "./preferences";
import { canClean, expiredCopies, type Candidate } from "./watchedCleanup";

export type Owner = { id: number; uuid: string; name: string };
export type Entry = {
  id: string;
  key: string;
  title: string;
  channel: string;
  channelId?: string;
  native?: boolean;
  manual?: boolean;
  finishedAt?: string | null;
  thumbnail: string;
  artwork?: boolean;
  bytes?: number;
  error?: string;
  transfer?: string;
  base: Checkpoint;
  lastPlayedAt?: number;
  pending?: Sample;
  unconfirmed?: Position;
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
let lastRefresh = 0;
let syncing = Promise.resolve();
const removing = new Set<string>();
const emptyMirror = { indexed: false, count: 0, lastSync: 0, error: "", restricted: false, transfers: {} as Record<string, string> };
let mirror = emptyMirror;
let indexRequest = 0;
const pendingRemovals = new Map<string, { resolve: () => void; reject: () => void }>();
let active: { key: string; abort: AbortController } | undefined;
const subscribers = new Set<() => void>();
const subscribe = (fn: () => void) => { subscribers.add(fn); return () => { subscribers.delete(fn); }; };
export const useLibrary = () => useSyncExternalStore(subscribe, () => items);
export const useMirror = () => useSyncExternalStore(subscribe, () => mirror);
export const usePhoneIndexReady = () => useSyncExternalStore(subscribe, () => mirror.indexed);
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

function account() {
  const { auto, background, wifi, charging, minutes } = preferences();
  return { uuid: owner?.uuid, user: owner?.id, online, auto, background, wifi, charging, minutes,
    legacy: items.filter(item => !item.native).map(item => item.id),
    legacySaved: items.filter(item => !item.native && item.bytes).map(item => item.id) };
}

export function refreshMirror(now = true) {
  if (owner && !leaving) send("account", { ...account(), now });
}

// Android can report a download-time snapshot after the stream has already saved progress.
let stream: { id: string; uuid: string; base: Checkpoint } | undefined;

export function trackStream(video: Video) {
  const current = owner && { id: video.video_id, uuid: owner.uuid, base: checkpoint(video) };
  if (current) stream = current;
  return () => { if (stream === current) stream = undefined; };
}

export function mergeMirror(entries: Entry[], files: Entry[], uuid: string) {
  const byId = new Map(entries.map(e => [e.id, e]));
  for (const file of files) {
    const old = byId.get(file.id);
    if (old && (!old.native || old.bytes)) continue;
    const active = stream?.uuid === uuid && stream.id === file.id ? stream.base : undefined;
    const base = active && active.observedAt > file.base.observedAt ? active : file.base;
    byId.set(file.id, { ...file, key: old?.key ?? `${uuid}:${file.id}`, native: true,
      manual: file.manual || old?.manual, pending: old?.pending, unconfirmed: old?.unconfirmed, conflict: old?.conflict,
      base: old && (old.pending || old.base.observedAt > base.observedAt) ? old.base : base });
  }
  return [...byId.values()];
}

async function loadMirror(uuid: string) {
  const request = ++indexRequest;
  const url = mediaUrl("index");
  if (!url) return;
  try {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw new Error();
    const { files, count, lastSync, error } = await response.json() as typeof emptyMirror & { files: Entry[] };
    if (owner?.uuid !== uuid || request !== indexRequest || url !== mediaUrl("index")) return;
    mirror = { ...mirror, indexed: true, count, lastSync, error };
    const merged = mergeMirror(items, files.filter(f => !pendingRemovals.has(f.id)), uuid);
    publish(merged, merged.length !== items.length || merged.some((e, i) => items[i] !== e));
  } catch {
    if (owner?.uuid === uuid && request === indexRequest) {
      mirror = { ...mirror, indexed: true, error: "Could not read the phone library." };
      publish(items, false);
    }
  }
}

// Moving a slider or changing the theme must not start a network job.
let lastSchedule = "";
subscribePreferences(() => {
  const { auto, background, wifi, charging, minutes } = preferences();
  const schedule = JSON.stringify([owner?.uuid, auto, background, wifi, charging, minutes]);
  if (schedule !== lastSchedule) refreshMirror();
  lastSchedule = schedule;
});
listen(message => {
  const { type, uuid, status, id } = message;
  if (type === "ready") {
    if (owner) { refreshMirror(online); void transferNext(); }
    else if (leaving || !savedOwner()) send("logout");
    return;
  }
  if (!uuid || owner?.uuid !== uuid) return;
  if (type === "removed" && id) { pendingRemovals.get(id)?.resolve(); return; }
  if (type === "store") mirror = { ...mirror, restricted: !!message.restricted };
  if (type === "sync" && id && status && status !== "details") {
    const transfers = { ...mirror.transfers };
    if (status === "ready") delete transfers[id];
    else transfers[id] = status;
    mirror = { ...mirror, transfers };
    const entry = getEntry(id);
    if (entry?.native && !entry.bytes && status === "failed") update(entry.key, { error: "Transfer failed. Retry when connected." });
    publish(items, false);
  }
  if (type === "store" || status === "done" || status === "ready") void loadMirror(uuid);
});

export function setSession(next: Owner | null, connected: boolean, trustedClock = false) {
  if (leaving) return;
  const changed = owner?.uuid !== next?.uuid;
  const reconnected = connected && !online;
  if (!connected || changed) active?.abort.abort();
  online = connected;
  clockVerified = trustedClock;
  if (next) localStorage.setItem(ownerKey, JSON.stringify(next));
  else localStorage.removeItem(ownerKey);
  if (changed && owner && next) send("logout");
  owner = next;
  if (changed) {
    stream = undefined;
    ++indexRequest;
    for (const pending of pendingRemovals.values()) pending.reject();
    pendingRemovals.clear();
    mirror = emptyMirror;
    publish(next ? JSON.parse(localStorage.getItem(catalogKey(next.uuid)) ?? "[]") : [], false);
    selectPreferences(next?.uuid);
  }
  if (!next) send("logout");
  else if (!changed && reconnected) refreshMirror();
  if (connected && next) {
    void transferNext();
    const prefs = preferences();
    const due = (prefs.useServerCleanup || prefs.cleanupHours > 0) && Date.now() - lastRefresh >= prefs.minutes * 60_000;
    void syncLibrary(changed || reconnected || due);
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
  const entry: Entry = { id, key: `${owner.id}:${crypto.randomUUID()}`, title: video.title, channelId: video.channel_id, manual: true,
    channel: video.channel_title, thumbnail: img(video.thumbnail), base: checkpoint(video) };
  publish([entry, ...items]);
  void navigator.storage?.persist?.().catch(() => {});
  void transferNext();
}

export function watchingId() {
  const player = document.querySelector<HTMLElement>("[data-phone-video], [data-server-video]");
  return player?.dataset.phoneVideo ?? player?.dataset.serverVideo ?? location.pathname.match(/^\/watch\/([\w-]+)/)?.[1];
}

export async function removeEntry(entry: Entry) {
  const live = getEntry(entry.id);
  if (!owner || live?.key !== entry.key || removing.has(entry.key)) return;
  if (entry.id === watchingId()) throw new Error("Close the player before removing this file.");
  if (live.pending || live.conflict) throw new Error("Sync progress before removing this file.");
  const uuid = owner.uuid;
  removing.add(entry.key);
  if (active?.key === entry.key) active.abort.abort();
  try {
    if (entry.native && !available()) throw new Error("Phone unavailable");
    if (available()) await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => { pendingRemovals.delete(entry.id); reject(); }, 5000);
      pendingRemovals.set(entry.id, { resolve: () => { clearTimeout(timer); resolve(); }, reject: () => { clearTimeout(timer); reject(); } });
      send("remove", { id: entry.id, uuid });
    });
    if (!entry.native) await Promise.all([deleteFile(entry.key), deleteFile(entry.key + ":image")]);
    if (owner?.uuid !== uuid) return;
    ++indexRequest;
    const transfers = { ...mirror.transfers };
    delete transfers[entry.id];
    mirror = { ...mirror, transfers };
    publish(items.filter(e => e.key !== entry.key));
    refreshMirror(false);
  } finally { removing.delete(entry.key); pendingRemovals.delete(entry.id); }
}

export function retry(entry: Entry) {
  update(entry.key, { error: undefined });
  if (entry.native) { send("save", { ...account(), id: entry.id }); return; }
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
  if (available() && state.download && state.download.status !== "error") {
    signal.throwIfAborted();
    update(key, { native: true, transfer: undefined });
    send("save", { ...account(), id });
    return;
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
  // Don't start an IndexedDB copy while Android is still attaching its port after an upgrade.
  if (!available() && typeof navigator !== "undefined" && /; wv\)/.test(navigator.userAgent)) return;
  const entry = [...items].reverse().find(e => !e.native && !e.bytes && !e.error && !removing.has(e.key));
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

export function sample(key: string, position: number, duration: number, watched = false, first = false) {
  const entry = items.find(e => e.key === key);
  if (!entry || !Number.isFinite(position) || !Number.isFinite(duration) || position < 0 || duration <= 0) return;
  const pending = { position: Math.min(position, duration), duration, changedAt: Date.now(),
    watched: watched || entry.base.watched || !!entry.pending?.watched };
  update(key, { pending, visit: first || entry.visit, syncError: undefined });
}

// /complete and /progress acknowledge different fields and can finish in either order.
export async function completePlayback(id: string) {
  const uuid = owner?.uuid;
  if (!canWriteProgress(id, uuid)) return;
  const key = getEntry(id)?.key;
  await api.complete(id);
  if (stream?.id === id && stream.uuid === uuid) stream.base = { ...stream.base, watched: true, observedAt: Date.now() };
  const entry = getEntry(id);
  if (!entry || (key && entry.key !== key) || owner?.uuid !== uuid || entry.conflict) return;
  update(entry.key, {
    base: { ...entry.base, watched: true, observedAt: Date.now() },
    pending: entry.pending && { ...entry.pending, watched: true },
  });
}

// Mirror online playback on saved videos so a cold offline start has the last acknowledged position.
export function onlineSample(id: string, position: number, duration: number, accepted: boolean) {
  const now = Date.now();
  if (accepted && stream?.id === id) stream.base = { ...stream.base, position, duration, observedAt: now };
  const entry = getEntry(id);
  if (!entry || entry.pending) return;
  if (!accepted) sample(entry.key, position, duration);
  else update(entry.key, { lastPlayedAt: now, base: { ...entry.base, position, duration, observedAt: now } });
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

async function freshVideo(id: string) {
  const { video } = await http<{ video: Video }>(`/videos/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (video.video_id !== id) throw new Error("Wrong video");
  return video;
}

async function syncOne(entry: Entry, choice?: Choice) {
  const { key, id, pending } = entry;
  const current = () => online && !removing.has(key) ? items.find(e => e.key === key) : undefined;
  if (current() !== entry) return;
  const video = await freshVideo(id);
  let server = checkpoint(video);
  if (current() !== entry) return;
  if (!pending) {
    update(key, { base: server, syncError: undefined, lastPlayedAt: samePosition(entry.base, server) ? entry.lastPlayedAt : undefined });
    const saved = current();
    if (saved && !entry.syncError && server.watched) return { entry: saved, video };
    return;
  }
  let decision = reconcile(entry.base, pending, server);
  if (choice) {
    if (choice.local === pending && samePosition(choice.remote, server)) decision = choice.side;
    else if (!samePosition(pending, server)) decision = "ask";
  } else if (decision === "ask" && !entry.conflict && entry.unconfirmed && samePosition(entry.unconfirmed, server)) {
    // The server committed our PUT but its reply was lost as the phone went offline.
    decision = "phone";
  } else if (decision === "ask" && !entry.conflict && clockVerified) {
    const visit = await findVisit(id, server).catch(() => undefined);
    decision = reconcile(entry.base, pending, server, visit);
    if (decision !== "ask" && current() === entry) {
      const latest = checkpoint(await freshVideo(id));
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
    // /progress updates only the position and duration, not the watched flag.
    update(key, { unconfirmed: { position, duration, watched: server.watched } });
    await api.saveProgress(id, position, duration);
    if (!current()) return;
    base = { position, duration, watched: server.watched, observedAt: Date.now() };
    update(key, { base, conflict: undefined, unconfirmed: undefined });
    if (watched && !server.watched) {
      await api.complete(id);
      base = { ...base, watched: true };
    } else if (entry.visit) await api.watch(id);
    // Both /watch and /complete can add a history row after /progress returns.
    base = { ...base, observedAt: Date.now() };
  }
  const latest = current();
  if (latest) update(key, { base, conflict: undefined, unconfirmed: undefined, syncError: undefined,
    lastPlayedAt: samePosition(base, pending) ? pending.changedAt : undefined,
    ...(latest.pending === pending ? { pending: undefined, visit: undefined } : { visit: false }) });
}

async function verifyOwner(profile: Owner) {
  const result = await http<{ profiles: Profile[]; active_id: number }>("/profiles", { cache: "no-store" });
  if (!online || owner?.uuid !== profile.uuid || owner.id !== profile.id) return false;
  if (result.active_id === profile.id && result.profiles.some(p => p.id === profile.id && p.uuid === profile.uuid && p.is_child === false)) return true;
  forgetSession();
  window.location.reload();
  return false;
}

async function cleanWatched(candidates: Candidate[], profile: Owner) {
  if (!candidates.length || !clockVerified || !online || owner?.uuid !== profile.uuid) return;
  const prefs = preferences();
  const expired = await expiredCopies(candidates, profile.id, prefs, Date.now());
  for (const { entry, video } of expired) {
    if (!online || owner?.uuid !== profile.uuid || !clockVerified || preferences() !== prefs) break;
    // History and downloads may have taken several requests. Recheck before deleting.
    const latest = await freshVideo(entry.id);
    if (!await verifyOwner(profile)) break;
    if (getEntry(entry.id) !== entry || preferences() !== prefs || !clockVerified ||
        latest.in_history !== video.in_history || latest.liked !== video.liked || latest.download_status !== video.download_status ||
        !samePosition(checkpoint(latest), entry.base) || !canClean(entry, latest, watchingId())) continue;
    try { await removeEntry(entry); }
    catch { update(entry.key, { syncError: "Could not remove phone copy. Will retry." }); }
  }
}

async function syncBatch(refresh: boolean, choice?: Choice) {
  if (!online || !owner) return;
  const profile = owner;
  if (refresh) lastRefresh = Date.now();
  const work = items.filter(e => choice ? e.key === choice.key : !e.conflict && (e.pending || (refresh && e.bytes)));
  if (!work.length) return;
  try {
    if (!await verifyOwner(profile)) return;
    const candidates: Candidate[] = [];
    for (const entry of work.sort((a, b) => Number(!!b.pending) - Number(!!a.pending))) {
      if (!online || owner?.uuid !== profile.uuid) break;
      try {
        const candidate = await syncOne(entry, choice);
        if (candidate) candidates.push(candidate);
      }
      catch { update(entry.key, { syncError: "Could not sync. Will retry." }); }
    }
    await cleanWatched(candidates, profile);
  } catch { /* Missing profile or cleanup data: keep the files and retry next refresh. */ }
}

export function syncLibrary(refresh = false, choice?: Choice) {
  // Don't drop a pause or manual choice just because a refresh is in flight.
  syncing = syncing.then(() => syncBatch(refresh, choice));
  return syncing;
}

export async function prepareServerPlayback({ id, key }: Entry) {
  const current = getEntry(id);
  if (!online || current?.key !== key || current.conflict) return;
  if (current.pending) await syncLibrary();
  // The profile, connection or pending sample can change while the write is in flight.
  const saved = getEntry(id);
  if (online && saved?.key === key && !saved.pending && !saved.conflict) return saved;
}