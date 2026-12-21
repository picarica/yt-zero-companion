import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { listen, send } from "./native";
import type { Entry } from "./library";
import { preferences, subscribePreferences } from "./preferences";
import { watchPhoneFrames } from "./videoFrames";

export type WatchSource = "checking" | "server" | "phone";

export function watchSource(search: string, saved: Entry | undefined, { localFirst, offline, indexed, previous }: {
  localFirst: boolean; offline: boolean; indexed: boolean; previous?: WatchSource;
}): WatchSource {
  const params = new URLSearchParams(search);
  const prefer = offline || params.has("phone") || (localFirst && !params.has("server") && !params.has("room"));
  if (!saved?.bytes) return prefer && !indexed && previous !== "server" ? "checking" : "server";
  // Keep a phone session through reconnects, but never pin a stream over a newly finished copy.
  if (prefer || previous === "phone" || (saved.pending && previous !== "server")) return "phone";
  return "server";
}

export function shouldApplyServerPosition(entry: Entry, position: number | null) {
  // lastPlayedAt marks our own acknowledged progress, including a stream's final write during handoff.
  return !entry.pending && entry.lastPlayedAt == null && entry.base.position !== position;
}

// A late play/ready event from a retiring player must never reclaim the session.
export function playbackOwner() {
  let stopPrevious: (() => void) | undefined;
  return (stop: () => void) => {
    stopPrevious?.();
    stopPrevious = stop;
    return () => { if (stopPrevious === stop) stopPrevious = undefined; };
  };
}
const claimPlayback = playbackOwner();

export function playbackHandoff(media: HTMLMediaElement) {
  if (!media.isConnected || media.readyState < 1 || !Number.isFinite(media.duration) || media.duration <= 0 ||
      !Number.isFinite(media.currentTime) || media.currentTime < 0 || media.currentTime > media.duration) return;
  const audio = media.tagName === "AUDIO";
  // No handoff means a fresh autoplay, which would replay a finished stream on disconnect.
  if (media.ended || media.currentTime === media.duration) return { audio, start: 0, autoplay: false };
  return { audio, start: media.currentTime, autoplay: !media.paused };
}
export type Handoff = NonNullable<ReturnType<typeof playbackHandoff>>;

// A paused handoff seeks to the actual frame, not necessarily the server's saved position.
export function isInitialSeek(time: number, handoffStart: number | undefined, position: number | null) {
  return Math.abs(time - (handoffStart ?? position ?? 0)) < 0.01;
}

export function releaseMedia(media: HTMLMediaElement) {
  media.pause();
  media.removeAttribute("src");
  media.load();
}

function silence(this: HTMLMediaElement) { this.pause(); }

export function useMediaLifetime(ref: RefObject<HTMLMediaElement | null>, enabled = true) {
  // Suspense cleans up layout effects when hiding the tree, possibly long before detaching it.
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media || !enabled) return;
    media.removeEventListener("play", silence);
    return () => {
      media.addEventListener("play", silence);
      media.pause();
    };
  }, [ref, enabled]);
  useEffect(() => {
    const media = ref.current;
    if (!media || !enabled) return;
    return () => { if (!media.isConnected) releaseMedia(media); };
  }, [ref, enabled]);
}

export function useTransport(ref: RefObject<HTMLMediaElement | null>, title?: string, artist?: string, locked = false) {
  useMediaLifetime(ref);
  const info = useRef({ title, artist, locked });
  info.current = { title, artist, locked };
  useLayoutEffect(() => {
    const media = ref.current;
    if (!media) return;
    const stopFrames = media instanceof HTMLVideoElement && media.closest("[data-phone-video]") ? watchPhoneFrames(media) : undefined;
    const token = crypto.randomUUID();
    let active = true;
    let started = false;
    const visibility = () => {
      if (document.hidden && !preferences().playback) media.pause();
    };
    const close = () => {
      started = false;
      send("close", { token });
    };
    const relinquish = claimPlayback(() => {
      active = false;
      close();
      releaseMedia(media);
    });
    const report = () => {
      if (!active || !media.isConnected) {
        if (!media.paused) media.pause();
        return;
      }
      if (info.current.locked) return;
      if (media.ended || media.error) { close(); return; }
      if (!media.paused) started = true;
      if (!started) return;
      send("media", { token, ...info.current, position: Math.round(media.currentTime * 1000), speed: media.playbackRate,
        duration: Number.isFinite(media.duration) ? Math.round(media.duration * 1000) : 0, playing: !media.paused,
        background: preferences().playback });
    };
    const events = ["play", "playing", "pause", "seeked", "ratechange", "ended", "error"];
    events.forEach(event => media.addEventListener(event, report));
    if (!media.paused) report();
    document.addEventListener("visibilitychange", visibility);
    const stopPreferences = subscribePreferences(report);
    const unsubscribe = listen(({ type, token: target, value = 0 }) => {
      if (type === "ready") { report(); return; }
      if (type === "activity" && !value && !preferences().playback) media.pause();
      if (target !== token || !active || !started || info.current.locked) return;
      if (type === "play") void media.play().catch(() => {});
      if (type === "pause" || type === "stop") media.pause();
      if (type === "stop") close();
      if ((type === "seek" || type === "skip") && Number.isFinite(media.duration)) {
        media.currentTime = Math.max(0, Math.min(media.duration, (type === "skip" ? media.currentTime : 0) + value / 1000));
      }
    });
    const exit = () => { media.pause(); close(); };
    window.addEventListener("pagehide", exit);
    return () => {
      active = false;
      relinquish();
      stopFrames?.();
      stopPreferences();
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", exit);
      events.forEach(event => media.removeEventListener(event, report));
      close();
    };
  }, [ref]);
}