import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Navigate, NavLink, useLocation } from "react-router-dom";
import { ArrowRight, Play } from "lucide-react";
import App from "../App";
import type { AuthStatus, Profile } from "../api";
import { invalidatePageGets } from "../apiHttp";
import { subscribe } from "../events";
import AppBootstrap from "../app-shell/AppBootstrap";
import { Button, Input } from "../components/ui";
import { currentOwner, forgetSession, getEntry, refreshMirror, savedOwner, setSession, useEntry, useLibrary } from "./library";
import { playbackHandoff, type Handoff } from "./transport";
import { destinations, parsePreferences, usePreferences, type Tab } from "./preferences";
import { listen, send } from "./native";
import { subscribeServerEvent } from "../serverEvents";
import { tabIcons } from "./tabIcons";
import { clocksMatch } from "./reconcile";
import { DeviceLibrary, DevicePlayer } from "./DeviceLibrary";
import { FloatingPlayer, WatchSurface, usePicture, type Dock } from "./FloatingPlayer";
import { OfflineFeed } from "./OfflineFeed";
import { offlinePage } from "./offlineCatalog";
import "./Companion.css";
import "./Eink.css";

const setup = location.origin === "https://setup.invalid";
const lastProfile = !setup && savedOwner();
if (lastProfile && parsePreferences(localStorage.getItem(`companion:prefs:${lastProfile.uuid}`)).eink) {
  document.documentElement.classList.add("phone-eink");
}
type Mode = "loading" | "offline" | "online" | "login";

function Setup() {
  const [address, setAddress] = useState("");
  const [error, setError] = useState(false);
  return <main className="device-setup"><form onSubmit={event => {
    event.preventDefault();
    try {
      const input = address.trim();
      const url = new URL(input.includes("://") ? input : `https://${input}`);
      if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/" || url.hostname === "setup.invalid") throw new Error();
      location.href = `ytzero-app://connect?origin=${encodeURIComponent(url.origin)}`;
    } catch { setError(true); }
  }}>
    <span className="logo-mark"><Play fill="currentColor" /></span>
    <h1>YT Zero <span>Companion</span></h1>
    <p>Sign in to sync subscriptions and copy your server downloads on Wi-Fi. You can change this in Companion settings.</p>
    <label htmlFor="server">Server address</label>
    <Input id="server" value={address} onChange={event => { setAddress(event.target.value); setError(false); }}
      autoCapitalize="none" autoCorrect="off" inputMode="url" placeholder="https://video.example.org" required />
    {error && <small role="alert">Enter an HTTPS address without a path or credentials.</small>}
    <Button variant="primary" type="submit" trailingIcon={<ArrowRight />} disabled={!address.trim()}>Connect</Button>
  </form></main>;
}

const CompanionSettings = lazy(() => import("./CompanionSettings"));
function Tabs() {
  const items = useLibrary();
  const { tabs, labels } = usePreferences();
  const visible: Tab[] = currentOwner() ? tabs : ["/", "/subscriptions", "/watchlist", "/history"];
  const attention = items.some(e => e.conflict || e.syncError || e.error);
  return <nav className="device-tabs" aria-label="Main">
    {visible.map(to => {
      const Icon = tabIcons[to];
      return <NavLink key={to} to={to} end={to === "/"} aria-label={destinations[to]}><Icon />
        {labels && <span>{destinations[to]}</span>}{to === "/downloads" && attention && <i aria-label="Needs attention" />}
      </NavLink>;
    })}
  </nav>;
}

async function probe<T>(path: string, signal: AbortSignal) {
  const sent = Date.now();
  const result = await fetch(`/api/${path}`, { signal, cache: "no-store", redirect: "manual" });
  if (result.status === 401 || result.status === 403 || result.type === "opaqueredirect") forgetSession();
  if (!result.ok) throw new Error("Unreachable");
  const trustedClock = clocksMatch(result.headers.get("Date"), sent, Date.now());
  const data: T = await result.json();
  return { data, trustedClock };
}

function ConnectedApp() {
  const [mode, setMode] = useState<Mode>("loading");
  const [checking, setChecking] = useState(false);
  const here = useLocation();
  const { pathname, search, key } = here;
  const prefs = usePreferences();
  const [retry, setRetry] = useState(0);
  const checkNow = useCallback(() => setRetry(n => n + 1), []);
  const watching = pathname.match(/^\/watch\/([\w-]+)/)?.[1];
  const [floating, setFloating] = useState<Dock>();
  const owner = currentOwner()?.uuid;
  const saved = useEntry(watching ?? floating?.id ?? "");
  const picture = floating && floating.owner === owner && (!watching || key === floating.route.key) &&
    !pathname.startsWith("/shorts") && (floating.local ? saved?.bytes : mode === "online") ? floating : undefined;
  const dock = picture?.pinned ? picture : undefined;
  useLayoutEffect(() => { if (!picture && floating) setFloating(undefined); }, [picture, floating]);
  usePicture(picture, setFloating);
  const [handoff, setHandoff] = useState<{ entry: string; mode: Handoff }>();
  useLayoutEffect(() => { setHandoff(undefined); }, [key]);
  const [route, setRoute] = useState({ key: "", local: false });
  const params = new URLSearchParams(search);
  const local = dock ? dock.local : !!watching && !!saved?.bytes && (mode === "offline" || (key === route.key ? route.local :
    !!saved.pending || params.has("phone") || (prefs.localFirst && !params.has("room") && !params.has("server"))));
  useLayoutEffect(() => {
    if (mode !== "loading" && (key !== route.key || local !== route.local)) setRoute({ key, local });
  }, [key, mode, local, route]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--phone-scale", String(prefs.size / 100));
    root.classList.toggle("phone-large", prefs.largeControls);
    if (mode !== "loading") root.classList.toggle("phone-eink", prefs.eink);
  }, [prefs, mode]);
  useEffect(() => {
    if (mode === "loading") return;
    const apply = () => send("appearance", { eink: prefs.eink });
    apply();
    return listen(({ type }) => { if (type === "ready") apply(); });
  }, [prefs.eink, mode]);
  useEffect(() => {
    if (mode !== "online" || !currentOwner()) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => { clearTimeout(timer); timer = setTimeout(() => refreshMirror(), 2000); };
    const stop = [subscribeServerEvent("downloads", refresh), subscribeServerEvent("channel-sync", refresh),
      subscribe("phone-comments-changed", refresh), subscribe("player-settings-changed", refresh)];
    return () => { clearTimeout(timer); stop.forEach(fn => fn()); };
  }, [mode]);

  useEffect(() => {
    let active = true;
    let running: AbortController | undefined;
    let last: Mode = "loading";
    const change = (next: Mode) => {
      if (last !== next) invalidatePageGets();
      last = next;
      setMode(next);
    };
    const offline = () => {
      running?.abort();
      // Capture before the route swaps players, not from the last throttled progress write.
      const wrap = document.querySelector<HTMLElement>(".watch-player[data-server-video]");
      const media = wrap?.querySelector<HTMLMediaElement>(".lp-video, .audio-mode-media");
      const entry = getEntry(wrap?.dataset.serverVideo ?? "");
      const floatingVideo = !!wrap?.closest(".phone-dock");
      if (media && entry?.bytes && !entry.pending && !entry.conflict && (floatingVideo || location.pathname.split("/")[2] === entry.id)) {
        const mode = playbackHandoff(media);
        if (mode) {
          setHandoff({ entry: entry.key, mode });
          if (floatingVideo) setFloating(current => current?.id === entry.id ? { ...current, local: true } : current);
        }
      }
      setSession(savedOwner(), false);
      change("offline");
    };
    const check = async () => {
      if (running) return;
      const controller = new AbortController();
      running = controller;
      setChecking(true);
      const timer = setTimeout(() => controller.abort(), 5500);
      try {
        const { data: status, trustedClock: authClock } = await probe<AuthStatus>("auth/status", controller.signal);
        if (!active || controller.signal.aborted) return;
        if (typeof status.authenticated !== "boolean") throw new Error("Not a YT Zero server");
        if (!status.authenticated) {
          forgetSession();
          change("login");
          return;
        }
        const { data: { profiles, active_id }, trustedClock } = await probe<{ profiles: Profile[]; active_id: number }>("profiles", controller.signal);
        if (!active || controller.signal.aborted) return;
        const profile = profiles.find(p => p.id === active_id);
        if (profile?.is_child === false && profile.uuid) setSession({ id: active_id, uuid: profile.uuid, name: profile.name }, true, authClock && trustedClock);
        else forgetSession();
        change("online");
      } catch {
        if (active) offline();
      } finally {
        clearTimeout(timer);
        running = undefined;
        if (active) setChecking(false);
      }
    };
    let background = false;
    const foreground = () => { if (!background && !document.hidden) void check(); };
    const unlisten = listen(({ type, value }) => {
      if (type !== "activity") return;
      background = !value;
      if (value) foreground();
    });
    const interval = setInterval(foreground, 15000);
    window.addEventListener("offline", offline);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", foreground);
    if (navigator.onLine) void check(); else offline();
    return () => {
      active = false;
      unlisten();
      running?.abort();
      clearInterval(interval);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [retry]);

  useLayoutEffect(() => {
    if (local || mode === "offline" || pathname === "/companion" || pathname === "/settings") window.scrollTo(0, 0);
  }, [pathname, local]);

  if (mode === "loading") return <AppBootstrap />;
  if (mode === "login") return <App />;
  const offline = mode === "offline";
  if (pathname === "/device") return <Navigate to="/downloads?filter=phone" replace />;
  if (pathname === "/companion" && !currentOwner()) return <Navigate to="/downloads" replace />;
  const page = offlinePage(pathname);
  if (offline && currentOwner() && !(local && watching) && !page) return <Navigate to="/" replace />;
  const enterPip = () => {
    if (!watching || !owner || floating) return;
    setFloating({ route: here, id: watching, owner, local, token: crypto.randomUUID(), pinned: false });
  };
  return <FloatingPlayer.Provider value={{ dock, enterPip }}>
    {local && saved && <WatchSurface><DevicePlayer key={saved.key} entry={saved} offline={offline} handoff={handoff?.entry === saved.key ? handoff.mode : undefined} /></WatchSurface>}
    {local && watching ? null : offline && currentOwner() && (page === "/companion" || page === "/settings") ?
        <main className="content"><Suspense fallback={<AppBootstrap />}><CompanionSettings offline /></Suspense></main> :
      !offline ? <App /> : !currentOwner() || page === "/downloads" ? <DeviceLibrary retry={checkNow} checking={checking} /> :
      <OfflineFeed key={pathname} page={page ?? "/"} retry={checkNow} checking={checking} />}
    {(!offline || currentOwner()) && (!watching || !prefs.hidePlaying) && !pathname.startsWith("/shorts") && <Tabs />}
  </FloatingPlayer.Provider>;
}

export default function Companion() {
  useEffect(() => {
    const back = () => {
      if (document.fullscreenElement) { void document.exitFullscreen(); return true; }
      if (document.querySelector('.ui-dialog')) {
        document.dispatchEvent(new Event("ytzero:shortcut-close"));
        return true;
      }
      if (document.querySelector('[role="dialog"], .ui-floating-popover__content')) {
        document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return true;
      }
      if (document.querySelector(".sidebar") && !document.body.classList.contains("sidebar-hidden") && innerWidth <= 760) {
        document.querySelector<HTMLButtonElement>(".sidebar-toggle-btn")?.click();
        return true;
      }
      return false;
    };
    Object.assign(window, { companionBack: back });
  }, []);
  return setup ? <Setup /> : <ConnectedApp />;
}