import { expect, test } from "bun:test";
import type { Video } from "../api";
import { mergeMirror, type Entry } from "./library";
import { canClean } from "./watchedCleanup";
import { cleanupLabel, defaults, interfaceSizes, parsePreferences, syncIntervals } from "./preferences";
import { phoneSearchEntries, phoneView } from "./settingsModel";
import { filterSettingsSearchEntries } from "../components/settings/settingsSearchModel";
import { releaseMedia, watchSource } from "./transport";
import { pictureAction, watchDestination, type Dock } from "./FloatingPlayer";

const base = { observedAt: 100, position: 11, duration: 65, watched: false };
const pending = { position: 15, duration: 65, changedAt: 200, watched: false };
const file: Entry = { id: "v", title: "First", channel: "Channel", thumbnail: "", key: "old", base, bytes: 42, native: true };

test("prefer phone checks Android first and picks up a copy that finishes during streaming", () => {
  const queued = { ...file, bytes: undefined };
  const loading = { localFirst: true, offline: false, indexed: false };
  expect(watchSource("", undefined, loading)).toBe("checking");
  expect(watchSource("", file, loading)).toBe("phone");
  expect(watchSource("", queued, { ...loading, indexed: true })).toBe("server");
  const [ready] = mergeMirror([queued], [file], "owner");
  expect(watchSource("?t=11", ready, { ...loading, indexed: true, previous: "server" })).toBe("phone");
  expect(watchSource("", undefined, { ...loading, previous: "server" })).toBe("server");
});

test("server overrides, watch rooms and opting out still allow offline fallback without switching back", () => {
  const online = { localFirst: false, offline: false, indexed: true };
  for (const [search, localFirst] of [["", false], ["?server", true], ["?room=abc", true]] as const) {
    const options = { ...online, localFirst };
    expect(watchSource(search, file, options)).toBe("server");
    expect(watchSource(search, file, { ...options, previous: "server" })).toBe("server");
    expect(watchSource(search, file, { ...options, offline: true, previous: "server" })).toBe("phone");
    expect(watchSource(search, file, { ...options, previous: "phone" })).toBe("phone");
  }
  expect(watchSource("?phone", file, online)).toBe("phone");
  expect(watchSource("", { ...file, pending }, online)).toBe("phone");
  expect(watchSource("", undefined, { ...online, offline: true })).toBe("server");
});

test("importing Android transfers preserves the legacy file, progress and an unresolved conflict", () => {
  const legacy = { ...file, native: undefined, pending, conflict: { ...base, position: 1 } };
  const merged = mergeMirror([legacy], [file, { ...file, id: "next" }], "owner");
  expect(merged.length).toBe(2);
  expect(merged[0]).toBe(legacy);
  expect(merged[1].key).toBe("owner:next");
  expect(mergeMirror(merged, [file, file], "owner")).toEqual(merged);
});

test("transfer completion keeps the manual flag, pending progress and its original baseline", () => {
  const queued = { ...file, key: "queue", bytes: undefined, manual: true, pending, conflict: base };
  const [finished] = mergeMirror([queued], [{ ...file, base: { ...base, position: 2 } }], "owner");
  expect(finished).toEqual({ ...queued, bytes: 42 });
});

test("both manual and automatic copies need confirmed, unprotected watched status and no pending changes", () => {
  const video = { video_id: "v", watched: 1, download_pinned: 0, download_playlist_protected: 0 } as Video;
  for (const patch of [{ manual: true }, { manual: false }, { native: false }]) {
    expect(canClean({ ...file, ...patch }, video)).toBe(true);
  }
  expect(canClean(file, video, "v")).toBe(false);
  for (const patch of [{ bytes: undefined }, { pending }, { syncError: "retry" }, { error: "retry" }, { conflict: base }]) {
    expect(canClean({ ...file, ...patch }, video)).toBe(false);
  }
  for (const patch of [{ video_id: "other" }, { watched: 0 }, { download_pinned: 1 }, { download_playlist_protected: 1 }, { download_playlist_protected: undefined }]) {
    expect(canClean(file, { ...video, ...patch })).toBe(false);
  }
});

test("cleanup upgrades days to hours and rejects invalid delays instead of deleting early", () => {
  for (const days of [0, 2, 7, 30]) expect(parsePreferences(JSON.stringify({ cleanup: days })).cleanupHours).toBe(days * 24);
  for (const hours of [-1, 0.1, 721, "5"]) expect(parsePreferences(JSON.stringify({ cleanupHours: hours })).cleanupHours).toBe(0);
  expect(parsePreferences(null).useServerCleanup).toBe(true);
  expect(parsePreferences('{"cleanup":0}').useServerCleanup).toBe(false);
  expect(parsePreferences('{"cleanupHours":0}').useServerCleanup).toBe(false);
  expect(parsePreferences('{"cleanupHours":25,"eink":true}')).toEqual({ ...defaults, useServerCleanup: false, cleanupHours: 25, eink: true });
  expect(parsePreferences(JSON.stringify(defaults))).toEqual(defaults);
  expect([0, 1, 25, 48, 720].map(cleanupLabel)).toEqual(["Never", "After 1 hour", "After 1 day 1 hour", "After 2 days", "After 30 days"]);
});

test("navigation keeps allowed tabs in order and rejects corrupt or unsafe settings", () => {
  expect(parsePreferences("broken")).toEqual({ ...defaults, useServerCleanup: false });
  expect(parsePreferences('{"tabs":[],"auto":"false","minutes":1,"cleanup":-3}')).toEqual({ ...defaults, useServerCleanup: false });
  expect(parsePreferences('{"tabs":["/history","/history","/__proto__","/device","/","/downloads"],"auto":false}'))
    .toEqual({ ...defaults, tabs: ["/history", "/", "/downloads"], auto: false });
  expect(parsePreferences('{"tabs":["/liked","/","/downloads","/settings","/companion","/history"]}').tabs)
    .toEqual(["/liked", "/", "/downloads", "/settings", "/companion"]);
});

test("phone controls retain every supported preset and the last custom cleanup delay", () => {
  expect(interfaceSizes).toEqual([100, 110, 120, 130]);
  expect(syncIntervals).toEqual([15, 30, 60, 180]);
  for (const size of interfaceSizes) for (const minutes of syncIntervals) {
    const saved = parsePreferences(JSON.stringify({ size, minutes, useServerCleanup: true, cleanupHours: 1 }));
    expect(saved).toEqual({ ...defaults, size, minutes, cleanupHours: 1 });
    expect(parsePreferences(JSON.stringify({ ...saved, useServerCleanup: false })).cleanupHours).toBe(1);
  }
});

test("fullscreen landscape defaults on for upgrades and can be disabled independently of background playback", () => {
  expect(parsePreferences(null).forceLandscape).toBe(true);
  expect(parsePreferences('{"playback":false}').forceLandscape).toBe(true);
  expect(parsePreferences('{"forceLandscape":"false"}').forceLandscape).toBe(true);
  expect(parsePreferences('{"forceLandscape":false}')).toEqual({ ...defaults, forceLandscape: false });
});

test("obsolete automatic PiP and portrait options do not override the player or grid after upgrade", () => {
  const saved = parsePreferences(JSON.stringify({ ...defaults, pip: true, singleColumn: true, playback: false, useServerCleanup: false, cleanupHours: 1 }));
  expect(saved).toEqual({ ...defaults, playback: false, useServerCleanup: false, cleanupHours: 1 });
});

const picture: Dock = { id: "v", owner: "profile", local: false, token: "request", pinned: false,
  route: { pathname: "/watch/v/playlist/queue", search: "?server&t=10", hash: "#chapter", state: null, key: "watch" } };

test("only a matching Android PiP confirmation leaves Watch for browsing", () => {
  const event = { type: "picture", token: picture.token };
  expect(pictureAction(picture, { type: "activity" })).toBe(undefined);
  expect(pictureAction(picture, { ...event, status: "ready" })).toBe("show");
  expect(pictureAction(picture, { ...event, status: "unavailable" })).toBe("close");
  expect(pictureAction(picture, { ...event, status: "pinned", token: "old" })).toBe(undefined);
  expect(pictureAction(picture, { ...event, status: "pinned" })).toBe("browse");
});

test("PiP expansion restores the current source after a handoff, unlike dismissal", () => {
  const pinned = { ...picture, pinned: true, local: true };
  const event = { type: "picture", token: pinned.token };
  expect(pictureAction(pinned, { ...event, status: "pinned" })).toBe(undefined);
  expect(pictureAction(pinned, { ...event, status: "dismiss" })).toBe("close");
  expect(pictureAction(pinned, { ...event, status: "expand" })).toBe("restore");
  expect(watchDestination(pinned)).toEqual({ pathname: picture.route.pathname, hash: "#chapter", search: "t=10&phone=" });
  expect(watchDestination(picture).search).toBe("server=&t=10");
  expect(watchDestination({ ...picture, route: { ...picture.route, search: "?t=10" } }).search).toBe("t=10");
});

test("phone search routes every preference to a valid category, not a server view", () => {
  const entries = phoneSearchEntries({ appearance: "App appearance", navigation: "Navigation", playback: "Playback", downloads: "Downloads", sync: "Sync" });
  for (const key of Object.keys(defaults)) {
    const entry = entries.find(item => item.id === key)!;
    expect(phoneView(entry.view)).toBe(entry.view);
  }
  for (const [query, view] of [
    ["retention", "downloads"], ["Wi-Fi", "sync"], ["wifi", "sync"], ["large player", "playback"],
    ["PiP", "playback"], ["landscape", "playback"], ["bottom bar", "navigation"], ["E-ink", "appearance"], ["eink", "appearance"],
  ]) {
    expect(filterSettingsSearchEntries(entries, query)[0].view).toBe(view);
  }
  for (const tab of [null, "profiles", "__proto__"]) expect(phoneView(tab)).toBe("appearance");
});

test("abandoned player renders cannot autoplay before the source effect mounts", async () => {
  // WebView can play a detached element even if React never commits it or runs its cleanup.
  for (const player of ["LocalPlayer", "AudioModePlayer"]) {
    const file = new URL(`../components/${player}.tsx`, import.meta.url);
    const source = await (await fetch(file)).text();
    const tag = source.match(/^\s*<(?:video|audio)\s[^>]*>/m)?.[0];
    expect(!!tag).toBe(true);
    expect(/\ssrc\s*=/.test(tag!)).toBe(false);
  }
});

test("closing a detached player pauses it and releases the decoder, not just its URL", () => {
  const calls: string[] = [];
  releaseMedia({ pause: () => calls.push("pause"), removeAttribute: (name: string) => calls.push(name), load: () => calls.push("load") } as unknown as HTMLMediaElement);
  expect(calls).toEqual(["pause", "src", "load"]);
});