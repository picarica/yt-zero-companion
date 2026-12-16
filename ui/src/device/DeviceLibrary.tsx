import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowUpDown, Check, CloudOff, HardDriveDownload, Play, RefreshCw, Trash2 } from "lucide-react";
import { Button, Dialog, IconButton, Input, ProgressBar } from "../components/ui";
import type { LocalPlayerHandle } from "../components/LocalPlayer";
import { isIncognitoMode } from "../incognitoMode";
import { readFile } from "./media";
import { currentOwner, fileSize, playbackFile, removeEntry, retry as retrySave, sample, syncLibrary, useLibrary, type Entry } from "./library";
import { ServerLink } from "./ServerLink";

const LocalPlayer = lazy(() => import("../components/LocalPlayer"));

function clock(value: number | null) {
  const sec = Math.floor(value ?? 0);
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor(sec / 60) % 60;
  return (hours ? `${hours}:${String(minutes).padStart(2, "0")}` : String(minutes)) + `:${String(sec % 60).padStart(2, "0")}`;
}

function Thumbnail({ entry }: { entry: Entry }) {
  const [url, setUrl] = useState("");
  const progress = entry.pending ?? entry.base;
  useEffect(() => {
    let active = true;
    let objectUrl: string | undefined;
    void readFile(entry.key + ":image").then(file => {
      if (active && file) setUrl(objectUrl = URL.createObjectURL(file));
    }).catch(() => {});
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [entry.key, entry.artwork]);
  return <div className="device-thumb">
    <img alt="" src={url || "/nothumbnail.jpg"} />
    {entry.bytes && <Play fill="white" />}
    {!!progress.duration && <ProgressBar value={progress.position ?? 0} max={progress.duration} label="Watched" />}
  </div>;
}

function Conflict({ entry, offline }: { entry: Entry; offline: boolean }) {
  const [open, setOpen] = useState(false);
  const { pending: local, conflict: remote, key } = entry;
  if (!remote || !local) return null;
  const choose = (side: "phone" | "server") => {
    setOpen(false);
    void syncLibrary(false, { key, side, local, remote });
  };
  return <>
    <Button size="sm" disabled={offline} leadingIcon={<ArrowUpDown />} onClick={() => setOpen(true)}>
      {offline ? "Resolve when online" : "Choose progress"}
    </Button>
    <Dialog open={open} onOpenChange={setOpen} title="Which position should we keep?" closeLabel="Decide later">
      <div className="device-conflict">
        <strong>{entry.title}</strong>
        <p>Both positions changed. The server history doesn’t tell us which is newer.</p>
        <Button disabled={offline} onClick={() => choose("phone")}>Phone · {clock(local.position)}{local.watched && " · Watched"}</Button>
        <Button disabled={offline} onClick={() => choose("server")}>Server · {clock(remote.position)}{remote.watched && " · Watched"}</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Decide later</Button>
      </div>
    </Dialog>
  </>;
}

export function DeviceLibrary({ offline, checking, retry }: { offline: boolean; checking: boolean; retry: () => void }) {
  const items = useLibrary();
  const [remove, setRemove] = useState<Entry>();
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const saved = items.filter(e => e.bytes);
  const visible = (offline ? saved : items).filter(e => `${e.title} ${e.channel}`.toLowerCase().includes(query.trim().toLowerCase()));
  const profile = currentOwner();
  const total = saved.reduce((sum, e) => sum + (e.bytes ?? 0), 0);
  const sync = async () => {
    setBusy(true);
    try { await syncLibrary(true); } finally { setBusy(false); }
  };
  return <main className="device-library">
    <header>
      <div><h1>On this device</h1><p>{profile?.name} {profile && "·"} {saved.length} saved · {fileSize(total)}</p></div>
      <IconButton label={offline ? "Reconnect" : "Sync progress"} icon={<RefreshCw className={busy || checking ? "spin" : ""} />}
        disabled={busy || checking} onClick={offline ? retry : sync} />
    </header>
    {offline && <div className="device-banner" role="status"><CloudOff size={20} />
      <span>{profile ? "Offline · Watch saved videos. Progress will sync when connected." : "Can’t reach the server. Connect to sign in first."}</span>
    </div>}
    {!!items.length && <Input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label="Search saved videos" placeholder="Search videos and channels" />}
    {message && <p role="alert">{message}</p>}
    {!visible.length && <div className="device-empty"><HardDriveDownload size={36} />
      <h2>{query ? "No matching videos" : "No videos saved yet"}</h2>
      {!query && <p>{offline ? "Connect to your server to save a video." : "Tap Save to phone on a video. You can play it here even without a connection."}</p>}
      {!offline && !query && <Link to="/">Browse feed</Link>}
    </div>}
    {visible.map(entry => {
      const progress = entry.pending ?? entry.base;
      const summary = <><Thumbnail entry={entry} /><div className="device-info">
        <strong>{entry.title}</strong><span>{entry.channel}</span>
        <small>{entry.bytes ? `${fileSize(entry.bytes)}${progress.duration ? ` · ${clock(progress.position)} / ${clock(progress.duration)}` : ""}` : entry.error ?? entry.transfer ?? "Waiting to save"}</small>
      </div></>;
      return <article key={entry.key}>
        {entry.bytes ? <Link to={`/device/${entry.id}`} className="device-summary">{summary}</Link> : <div className="device-summary">{summary}</div>}
        <div className="device-actions">
          {entry.error && <Button size="sm" onClick={() => retrySave(entry)}>Retry</Button>}
          {entry.conflict ? <Conflict entry={entry} offline={offline} /> : entry.syncError ? <small>{entry.syncError}</small>
            : entry.pending ? <small>Waiting to sync</small> : entry.bytes ? <small><Check size={14} /> Available offline</small> : null}
          <IconButton variant="ghost" label={entry.bytes ? `Remove ${entry.title}` : `Cancel ${entry.title}`} icon={<Trash2 />} onClick={() => setRemove(entry)} />
        </div>
      </article>;
    })}
    <ServerLink />
    <Dialog open={!!remove} onOpenChange={() => setRemove(undefined)} closeLabel="Keep" title={remove?.bytes ? "Remove phone copy?" : "Cancel transfer?"}
      footer={<><Button onClick={() => setRemove(undefined)}>Keep</Button><Button variant="danger" onClick={async () => {
        if (!remove) return;
        try { await removeEntry(remove); setMessage(""); } catch { setMessage("Could not remove the file. Try again."); }
        setRemove(undefined);
      }}>Remove</Button></>}>
      <p>{remove?.title}</p><p>The server copy is not affected. {remove?.pending && "Unsynced progress on this device will be lost."}</p>
    </Dialog>
  </main>;
}

export function DevicePlayer({ entry, offline }: { entry: Entry; offline: boolean }) {
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const resume = entry.pending ?? entry.base;
  const position = useRef(resume.position);
  const player = useRef<LocalPlayerHandle>(null);
  const first = useRef(true);
  const last = useRef(0);
  const key = entry.key;
  useLayoutEffect(() => {
    if (isIncognitoMode()) return;
    if (entry.conflict && !offline) player.current?.pauseVideo();
    if (!entry.pending && position.current !== entry.base.position) {
      // Apply a remote selection to the open player before it can sample the old position again.
      first.current = true;
      player.current?.pauseVideo();
      player.current?.seekTo(entry.base.position ?? 0);
    }
    position.current = resume.position;
  }, [entry.base, entry.conflict, entry.pending, offline, resume.position]);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    void playbackFile(entry).then(blob => {
      if (active) setSource(url = URL.createObjectURL(blob));
    }).catch(() => { if (active) setError("File unavailable. Download this video again."); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
      void syncLibrary();
    };
  }, [key]);
  const save = (video: HTMLVideoElement, force = false, seek = false) => {
    if (isIncognitoMode() || (!force && Date.now() - last.current < 1000) || !video.duration || video.seeking) return;
    if (first.current && video.paused && !video.ended && (!seek || Math.abs(video.currentTime - (position.current ?? 0)) < 0.01)) return;
    last.current = Date.now();
    sample(key, video.currentTime, video.duration, video.ended, first.current);
    first.current = false;
    if (force) void syncLibrary();
  };
  return <main className="device-player">
    <Link to="/device" replace><ArrowLeft />On this device</Link>
    <div className="device-screen" onTimeUpdateCapture={e => save(e.target as HTMLVideoElement)}
      onPauseCapture={e => save(e.target as HTMLVideoElement, true)} onSeekedCapture={e => save(e.target as HTMLVideoElement, true, true)}
      onEndedCapture={e => save(e.target as HTMLVideoElement, true)}>
      {source && <Suspense fallback={null}><LocalPlayer ref={player} src={source} title={entry.title} channelTitle={entry.channel}
        autoplay={!entry.conflict} startSeconds={resume.position === resume.duration ? 0 : resume.position ?? 0}
        onError={() => setError("This phone couldn’t play the saved format. Try another format on the server.")} /></Suspense>}
    </div>
    {error && <p role="alert">{error}</p>}
    <h1>{entry.title}</h1><p>{entry.channel}</p>
    <small>{offline ? "Offline" : "Playing phone copy"} · {isIncognitoMode() ? "Incognito" : entry.pending ? "Waiting to sync" : "Saved"}</small>
    <Conflict entry={entry} offline={offline} />
  </main>;
}