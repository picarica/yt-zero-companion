import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { listen, send } from "./native";
import { preferences, subscribePreferences } from "./preferences";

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
  if (!media.isConnected || media.ended || media.readyState < 1 || !Number.isFinite(media.duration) ||
      !Number.isFinite(media.currentTime) || media.currentTime < 0 || media.currentTime >= media.duration) return;
  return { audio: media.tagName === "AUDIO", start: media.currentTime, autoplay: !media.paused };
}
export type Handoff = NonNullable<ReturnType<typeof playbackHandoff>>;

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
      stopPreferences();
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", exit);
      events.forEach(event => media.removeEventListener(event, report));
      close();
    };
  }, [ref]);
}