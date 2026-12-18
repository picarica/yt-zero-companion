import type { SettingsSearchEntry } from "../components/settings/settingsSearchModel";
import type { Preferences } from "./preferences";

const views = ["appearance", "navigation", "playback", "downloads", "sync"] as const;
type PhoneView = typeof views[number];
type PhoneSetting = { view: PhoneView; label: string; description?: string };

export function phoneView(tab: string | null): PhoneView {
  return views.find(view => view === tab) ?? "appearance";
}

export const phoneSettings: Record<keyof Preferences | "notifications" | "sync" | "server", PhoneSetting> = {
  eink: { view: "appearance", label: "E-ink light mode", description: "Black text on white, clearer outlines and less motion. Videos keep their original colors." },
  size: { view: "appearance", label: "Interface size" },
  tabs: { view: "navigation", label: "Bottom bar", description: "Tab order and visibility" },
  labels: { view: "navigation", label: "Show tab labels" },
  hidePlaying: { view: "navigation", label: "Hide bar during playback" },
  largeControls: { view: "playback", label: "Large player controls", description: "Tap to show or hide controls. Double-tap left or right to skip 10 seconds. Keep tapping to skip farther." },
  localFirst: { view: "playback", label: "Prefer phone copy", description: "Play saved videos without streaming, even when online." },
  forceLandscape: { view: "playback", label: "Force landscape in fullscreen", description: "Rotate the video to landscape when you enter fullscreen. Turn off to follow your phone’s rotation settings." },
  playback: { view: "playback", label: "Background playback", description: "Keep listening on Home, in other apps and with the screen locked. Tap PiP in the player to watch over Companion and other apps." },
  auto: { view: "downloads", label: "Copy all server downloads", description: "Save every completed download for this profile, including existing videos. Turn off to choose videos yourself." },
  notifications: { view: "downloads", label: "Download notifications", description: "Show progress while saving videos to this phone." },
  useServerCleanup: { view: "downloads", label: "Use server settings", description: "Storage and cleanup for watched copies" },
  cleanupHours: { view: "downloads", label: "Custom phone delay", description: "Turn off Use server settings to set retention in hours." },
  background: { view: "sync", label: "Sync in background", description: "Refresh subscriptions and downloads when Android allows it." },
  minutes: { view: "sync", label: "Sync interval", description: "Turn on Sync in background to set how often Android checks." },
  wifi: { view: "sync", label: "Unmetered Wi-Fi only", description: "Applies to phone transfers and subscription refreshes. No roaming." },
  charging: { view: "sync", label: "Only while charging" },
  sync: { view: "sync", label: "Sync now" },
  server: { view: "sync", label: "Change server" },
};

export function phoneSearchEntries(names: Record<PhoneView, string>): SettingsSearchEntry[] {
  return Object.entries(phoneSettings).map(([id, setting]) => ({ id, ...setting, section: names[setting.view] }));
}