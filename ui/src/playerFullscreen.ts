type SafariVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void;
  webkitExitFullscreen?: () => void;
  webkitDisplayingFullscreen?: boolean;
};

export function isPlayerFullscreen(root: HTMLElement): boolean {
  return Boolean(root.ownerDocument.fullscreenElement || (root.querySelector("video") as SafariVideo | null)?.webkitDisplayingFullscreen);
}

/** Keep the initial call synchronous so a button's user activation reaches Safari. */
export function enterPlayerFullscreen(root: HTMLElement): void {
  if (isPlayerFullscreen(root)) return;
  const nativeVideo = () => {
    try { (root.querySelector("video") as SafariVideo | null)?.webkitEnterFullscreen?.(); } catch {}
  };
  // The server element is removed during a phone handoff. Its fullscreen host must survive it.
  const host = root.matches?.("[data-server-video]") && root.querySelector(".lp-video")
    ? root.closest<HTMLElement>(".phone-stage[data-handoff]") ?? root : root;
  if (host.requestFullscreen && root.ownerDocument.fullscreenEnabled !== false) {
    try { void host.requestFullscreen().catch(nativeVideo); } catch { nativeVideo(); }
  } else nativeVideo();
}

export function exitPlayerFullscreen(root: HTMLElement): void {
  if (root.ownerDocument.fullscreenElement) {
    void root.ownerDocument.exitFullscreen?.().catch(() => {});
  } else {
    try { (root.querySelector("video") as SafariVideo | null)?.webkitExitFullscreen?.(); } catch {}
  }
}

export function togglePlayerFullscreen(root: HTMLElement): void {
  if (isPlayerFullscreen(root)) exitPlayerFullscreen(root);
  else enterPlayerFullscreen(root);
}
