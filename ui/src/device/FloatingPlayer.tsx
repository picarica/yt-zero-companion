import { createContext, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import { useNavigate, type Location } from "react-router-dom";
import { listen, send } from "./native";
import "./FloatingPlayer.css";

export type Dock = { route: Location; local: boolean; owner: string; id: string; token: string; pinned: boolean };
export const FloatingPlayer = createContext<{ dock?: Dock; enterPip: () => void } | null>(null);

export function pictureAction(dock: Dock, message: { type: string; token?: string; status?: string }) {
  if (message.type !== "picture" || message.token !== dock.token) return;
  if (message.status === "ready" && !dock.pinned) return "show";
  if (message.status === "pinned" && !dock.pinned) return "browse";
  if (message.status === "expand" && dock.pinned) return "restore";
  if (message.status === "dismiss" || message.status === "cancel" || message.status === "unavailable") return "close";
}

export function watchDestination({ route, local }: Dock) {
  const query = new URLSearchParams(route.search);
  query.delete(local ? "server" : "phone");
  // Expanding a stream while a copy is still downloading isn't a server override.
  if (local) query.set("phone", "");
  return { pathname: route.pathname, search: query.toString(), hash: route.hash };
}

// Moving the video to a different document reloads its source. Paint just the frames instead.
function showPicture(source: HTMLVideoElement) {
  const view = window.open("about:blank", "_blank");
  if (!view || view === window) throw new Error("No picture window");
  const canvas = view.document.createElement("canvas");
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("No picture surface");
  view.document.body.style.cssText = "margin:0;background:black;overflow:hidden";
  canvas.style.cssText = "display:block;width:100vw;height:100vh;object-fit:contain";
  view.document.body.append(canvas);
  let frame = 0;
  let time = -1;
  let video: HTMLVideoElement | null = source;
  const draw = () => {
    if (view.closed) return;
    // A stream-to-download handoff replaces the element, not the PiP window.
    if (!video?.isConnected) {
      video = document.querySelector<HTMLVideoElement>(".phone-dock .lp-video");
      time = -1;
    }
    if (video && video.readyState >= 2 && video.videoWidth && video.videoHeight && time !== video.currentTime) {
      const scale = Math.min(1, 800 / Math.max(video.videoWidth, video.videoHeight));
      const width = Math.round(video.videoWidth * scale), height = Math.round(video.videoHeight * scale);
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      context.drawImage(video, 0, 0, width, height);
      time = video.currentTime;
    }
    frame = view.requestAnimationFrame(draw);
  };
  draw();
  return () => { if (!view.closed) view.cancelAnimationFrame(frame); };
}

export function usePicture(request: Dock | undefined, set: (dock?: Dock) => void) {
  const navigate = useNavigate();
  const current = useRef({ request, navigate });
  current.current = { request, navigate };
  const token = request?.token;
  useLayoutEffect(() => {
    if (!token) return;
    const video = document.querySelector<HTMLVideoElement>(".phone-watch .lp-video");
    if (!video) { set(); return; }
    let stop: (() => void) | undefined;
    const ended = (event: Event) => {
      if (event.target instanceof HTMLVideoElement && event.target.closest(".phone-dock")) set();
    };
    document.addEventListener("ended", ended, true);
    const unsubscribe = listen(message => {
      const { request: dock, navigate } = current.current;
      if (dock?.token !== token) return;
      if (message.type === "stop") { set(); return; }
      const action = pictureAction(dock, message);
      if (action === "show" && !stop) {
        try { stop = showPicture(video); send("pip-show", { token }); }
        catch { send("pip-failed", { token }); set(); }
      } else if (action === "browse") {
        set({ ...dock, pinned: true });
        navigate("/", { replace: true });
      } else if (action === "restore") {
        // The new route key releases the dock. Releasing before navigation unmounts the video.
        navigate(watchDestination(dock), { state: dock.route.state });
      } else if (action === "close") set();
    });
    const rect = video.getBoundingClientRect();
    send("pip", { token, aspect: video.videoHeight ? Math.round(video.videoWidth * 1000 / video.videoHeight) : 1778,
      left: rect.left * devicePixelRatio, top: rect.top * devicePixelRatio,
      right: rect.right * devicePixelRatio, bottom: rect.bottom * devicePixelRatio });
    return () => {
      unsubscribe();
      document.removeEventListener("ended", ended, true);
      stop?.();
      send("pip-close", { token });
    };
  }, [token, set]);
}

// The watch route stays mounted outside the browsing route's Suspense boundary.
export function WatchSurface({ children }: { children: ReactNode }) {
  const dock = useContext(FloatingPlayer)?.dock;
  return <div className={dock ? "phone-dock" : "phone-watch"} hidden={!!dock}>{children}</div>;
}