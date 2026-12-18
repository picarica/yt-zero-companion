import { useSyncExternalStore } from "react";
import type { DownloadConfigResponse } from "../api";

export const destinations = {
  "/": "Feed", "/subscriptions": "Subscriptions", "/watchlist": "Scheduled", "/downloads": "Downloads",
  "/history": "History", "/bookmarks": "Bookmarks", "/liked": "Liked", "/followed-playlists": "Playlists",
  "/search": "Search", "/settings": "Settings", "/companion": "Companion",
};
export type Tab = keyof typeof destinations;
export const defaultTabs: Tab[] = ["/", "/subscriptions", "/watchlist", "/downloads"];
export const maxTabs = 5;
export const interfaceSizes = [100, 110, 120, 130];
export const syncIntervals = [15, 30, 60, 180];
export const maxCleanupHours = 30 * 24;
export function cleanupLabel(hours: number) {
  if (!hours) return "Never";
  const days = Math.floor(hours / 24);
  const remaining = hours % 24;
  return "After " + [days && `${days} day${days === 1 ? "" : "s"}`, remaining && `${remaining} hour${remaining === 1 ? "" : "s"}`].filter(Boolean).join(" ");
}
export const defaults = {
  tabs: defaultTabs, labels: true, hidePlaying: true, size: 120, largeControls: true, eink: false,
  localFirst: true, playback: true, forceLandscape: true, auto: true, background: true, wifi: true, charging: false, minutes: 30,
  useServerCleanup: true, cleanupHours: 0,
};
export type Preferences = typeof defaults;
export function watchedCleanupHours(settings: DownloadConfigResponse["settings"], prefs: Preferences) {
  if (settings.keep_downloads !== 0 || settings.delete_watched !== 1 ||
      (settings.keep_liked !== 0 && settings.keep_liked !== 1)) return 0;
  const hours = prefs.useServerCleanup ? settings.delete_watched_hours : prefs.cleanupHours;
  return typeof hours === "number" && Number.isInteger(hours) && hours > 0 && hours <= maxCleanupHours ? hours : 0;
}

export function parsePreferences(raw: string | null): Preferences {
  try {
    const data = JSON.parse(raw ?? "{}");
    const next = { ...defaults };
    for (const key of Object.keys(defaults) as (keyof Preferences)[]) {
      if (typeof defaults[key] === "boolean" && typeof data[key] === "boolean") Object.assign(next, { [key]: data[key] });
    }
    if (interfaceSizes.includes(data.size)) next.size = data.size;
    if (syncIntervals.includes(data.minutes)) next.minutes = data.minutes;
    // Older builds stored the entire preference object, including Never. Don't opt it into deletion.
    if (typeof data.useServerCleanup !== "boolean" && ("cleanup" in data || "cleanupHours" in data)) next.useServerCleanup = false;
    const hours = data.cleanupHours ?? ([2, 7, 30].includes(data.cleanup) ? data.cleanup * 24 : 0);
    if (Number.isInteger(hours) && hours >= 0 && hours <= maxCleanupHours) next.cleanupHours = hours;
    if (Array.isArray(data.tabs)) {
      const tabs = [...new Set<Tab>(data.tabs)].filter(tab => Object.prototype.hasOwnProperty.call(destinations, tab)).slice(0, maxTabs);
      if (tabs.length) next.tabs = tabs;
    }
    return next;
  } catch { return { ...defaults, useServerCleanup: false }; }
}
let prefs = defaults;
let key = "";
const subscribers = new Set<() => void>();
export function subscribePreferences(fn: () => void) {
  subscribers.add(fn);
  return () => { subscribers.delete(fn); };
}
export const preferences = () => prefs;
export const usePreferences = () => useSyncExternalStore(subscribePreferences, preferences);
export function selectPreferences(uuid?: string) {
  key = uuid ? `companion:prefs:${uuid}` : "";
  prefs = key ? parsePreferences(localStorage.getItem(key)) : defaults;
  subscribers.forEach(fn => fn());
}
export function changePreference(patch: Partial<Preferences>) {
  if (!key) return;
  const next = parsePreferences(JSON.stringify({ ...prefs, ...patch }));
  localStorage.setItem(key, JSON.stringify(next));
  prefs = next;
  subscribers.forEach(fn => fn());
}