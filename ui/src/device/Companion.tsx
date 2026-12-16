import { useCallback, useEffect, useState } from "react";
import { Navigate, NavLink, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, Clock, History, Home, ListVideo, Play, Smartphone } from "lucide-react";
import App from "../App";
import type { AuthStatus, Profile } from "../api";
import { invalidatePageGets } from "../apiHttp";
import AppBootstrap from "../app-shell/AppBootstrap";
import { Button, Input } from "../components/ui";
import { currentOwner, forgetSession, savedOwner, setSession, useEntry, useLibrary } from "./library";
import { clocksMatch } from "./reconcile";
import { DeviceLibrary, DevicePlayer } from "./DeviceLibrary";
import "./Companion.css";

const setup = location.origin === "https://setup.invalid";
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
    <p>Connect to your home server to sign in and choose videos for offline viewing.</p>
    <label htmlFor="server">Server address</label>
    <Input id="server" value={address} onChange={event => { setAddress(event.target.value); setError(false); }}
      autoCapitalize="none" autoCorrect="off" inputMode="url" placeholder="https://video.example.org" required />
    {error && <small role="alert">Enter an HTTPS address without a path or credentials.</small>}
    <Button variant="primary" type="submit" trailingIcon={<ArrowRight />} disabled={!address.trim()}>Connect</Button>
  </form></main>;
}

function Tabs() {
  const items = useLibrary();
  const attention = items.some(e => e.conflict || e.syncError || e.error);
  return <nav className="device-tabs" aria-label="Main">
    <NavLink to="/" end><Home />Feed</NavLink>
    <NavLink to="/subscriptions"><ListVideo />Subscriptions</NavLink>
    <NavLink to="/watchlist"><Clock />Scheduled</NavLink>
    <NavLink to="/history"><History />History</NavLink>
    {currentOwner() && <NavLink to="/device"><Smartphone />On device{attention && <i aria-label="Needs attention" />}</NavLink>}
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
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [retry, setRetry] = useState(0);
  const checkNow = useCallback(() => setRetry(n => n + 1), []);
  const watching = pathname.match(/^\/watch\/([\w-]+)/)?.[1];
  const saved = useEntry(watching ?? "");
  const localId = pathname.match(/^\/device\/([\w-]+)$/)?.[1];
  const local = useEntry(localId ?? "");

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
    const foreground = () => { if (!document.hidden) void check(); };
    const interval = setInterval(foreground, 15000);
    window.addEventListener("offline", offline);
    window.addEventListener("online", check);
    document.addEventListener("visibilitychange", foreground);
    if (navigator.onLine) void check(); else offline();
    return () => {
      active = false;
      running?.abort();
      clearInterval(interval);
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", check);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [retry]);

  useEffect(() => {
    if (mode === "offline" && !localId && pathname !== "/device") {
      navigate(saved?.bytes ? `/device/${saved.id}` : "/device", { replace: true });
    }
  }, [mode, pathname, navigate, saved, localId]);

  if (mode === "loading") return <AppBootstrap />;
  if (mode === "login") return <App />;
  const offline = mode === "offline";
  const device = offline || pathname === "/device" || localId;
  if (device && !offline && !currentOwner()) return <Navigate to="/" replace />;
  if (saved?.pending && saved.bytes) return <Navigate to={`/device/${saved.id}`} replace />;
  if (local?.bytes) return <DevicePlayer key={local.key} entry={local} offline={offline} />;
  return <>
    {device ? <DeviceLibrary offline={offline} retry={checkNow} checking={checking} /> : <App />}
    {!offline && !watching && !pathname.startsWith("/shorts") && <Tabs />}
  </>;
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