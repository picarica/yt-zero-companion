import { inBackground } from "./native";

// A playing clock is not proof that WebView is still presenting video frames.
export function watchPhoneFrames(video: HTMLVideoElement) {
  if (!video.requestVideoFrameCallback) return;
  let pending: number | undefined;
  let since = 0;
  let position = 0;
  let repaired = false;
  const reset = () => {
    if (pending !== undefined) video.cancelVideoFrameCallback(pending);
    pending = undefined;
  };
  const check = () => {
    if (!video.isConnected || video.paused || video.ended || video.seeking || video.error || video.readyState < 3 ||
        !video.videoWidth || video.ownerDocument.hidden || inBackground) return reset();
    if (pending === undefined) {
      since = performance.now();
      position = video.currentTime;
      pending = video.requestVideoFrameCallback(() => { pending = undefined; repaired = false; });
      return;
    }
    if (repaired || performance.now() - since < 3000 || video.currentTime - position < 2) return;
    const rect = video.getBoundingClientRect();
    if (!rect.width || !rect.height || rect.bottom <= 0 || rect.top >= video.ownerDocument.documentElement.clientHeight) return reset();
    // Flush the stuck decoder once, without starting another player or resuming a pause.
    repaired = true;
    video.currentTime = video.currentTime;
  };
  video.addEventListener("timeupdate", check);
  video.addEventListener("seeking", reset);
  video.addEventListener("pause", reset);
  video.ownerDocument.addEventListener("visibilitychange", reset);
  return () => {
    reset();
    video.removeEventListener("timeupdate", check);
    video.removeEventListener("seeking", reset);
    video.removeEventListener("pause", reset);
    video.ownerDocument.removeEventListener("visibilitychange", reset);
  };
}