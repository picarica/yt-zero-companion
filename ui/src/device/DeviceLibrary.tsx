import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { listen, mediaUrl, usePrefix } from "./native";
import type { AppSettings, SponsorSegment, Video, VideoChapter, VideoComment, VideoCreator, VideoSubtitle } from "../api";
import { resolvePlaybackLanguage } from "../../../shared/uiLanguages";
import { resolveWatchCaptions } from "../pages/watchCaptions";
import { useI18n } from "../i18n";
import { activeSponsorSkip, savedSponsorSegments } from "../sponsorblock";
import { savedChapters, type Summary } from "./offlineCatalog";
import { SavedRelated } from "./OfflineFeed";
import { useArtwork } from "./useArtwork";
import { isInitialSeek, playbackHandoff, shouldApplyServerPosition, type Handoff } from "./transport";
import WatchSponsorPanel from "../components/watch/WatchSponsorPanel";
import WatchPlayerModeToggle from "../components/watch/WatchPlayerModeToggle";
import WatchSpeedMenu from "../components/watch/WatchSpeedMenu";
import WatchPlayerFeedback from "../pages/WatchPlayerFeedback";
import VideoCreators from "../components/VideoCreators";
import TagChip from "../components/TagChip";
import { WatchPanel } from "../components/WatchPanel";
import { normalizePlaybackSpeed, resolvePlaybackSpeeds } from "../../../shared/playbackSpeeds";
import { SavedComments } from "../components/VideoComments";
import WatchChapterPanel from "../components/watch/WatchChapterPanel";
import WatchVideoDescription from "../components/watch/WatchVideoDescription";
import { reachedWatchThreshold } from "../pages/watchRuntime";
import "../pages/WatchPage.css";
import "../pages/DownloadsPage.css";
import { handleVideoThumbnailError } from "../img";
import { ArrowLeft, ArrowUpDown, CloudOff, Ellipsis, HardDriveDownload, Play, RefreshCw, Smartphone, ThumbsUp } from "lucide-react";
import { Alert, Button, Dialog, EmptyState, IconButton, Input, PageHeader, ProgressBar, SectionHeader } from "../components/ui";
import type { LocalPlayerHandle } from "../components/LocalPlayer";
import { isIncognitoMode } from "../incognitoMode";
import { currentOwner, watchingId, playbackFile, prepareServerPlayback, removeEntry, retry as retrySave, sample, syncLibrary, useLibrary, useMirror, type Entry } from "./library";
import { ServerLink } from "./ServerLink";

const LocalPlayer = lazy(() => import("../components/LocalPlayer"));
const AudioModePlayer = lazy(() => import("../components/AudioModePlayer"));

function clock(value: number | null) {
  const sec = Math.floor(value ?? 0);
  const hours = Math.floor(sec / 3600);
  const minutes = Math.floor(sec / 60) % 60;
  return (hours ? `${hours}:${String(minutes).padStart(2, "0")}` : String(minutes)) + `:${String(sec % 60).padStart(2, "0")}`;
}

function Thumbnail({ entry }: { entry: Entry }) {
  const url = useArtwork(entry);
  const progress = entry.pending ?? entry.base;
  return <div className="device-thumb">
    <img alt="" onError={handleVideoThumbnailError} src={url} />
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

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

export function PhoneActions({ entry, offline = false }: { entry: Entry; offline?: boolean }) {
  const mirror = useMirror();
  return <>
    {entry.bytes ? <Link className="dl-phone" to={`/watch/${entry.id}?phone`}><Smartphone size={18} /> Play on phone</Link>
      : entry.error ? <Button onClick={() => retrySave(entry)}>Retry phone copy</Button>
      : <small>{mirror.transfers[entry.id] || entry.transfer || "Waiting to save"}</small>}
    {entry.conflict ? <Conflict entry={entry} offline={offline} /> : entry.syncError ? <small>{entry.syncError}</small>
      : entry.pending ? <small>Waiting to sync</small> : null}
  </>;
}

export function PhoneDownloadRow({ entry, offline, onMore }: { entry: Entry; offline?: boolean; onMore: () => void }) {
  const progress = entry.pending ?? entry.base;
  const href = `/watch/${entry.id}?phone`;
  return <div className="dl-row">
    <Link className="dl-thumb" to={href} aria-label={entry.title}><Thumbnail entry={entry} /></Link>
    <div className="dl-info">
      <Link className="dl-title" to={href}>{entry.title}</Link>
      <div className="dl-meta">{entry.channel} · Phone {formatBytes(entry.bytes)}
        {!!progress.duration && <span>{clock(progress.position)} / {clock(progress.duration)}</span>}
      </div>
    </div>
    <div className="dl-actions">
      <PhoneActions entry={entry} offline={offline} />
      <IconButton label={`More actions for ${entry.title}`} variant="ghost" onClick={onMore}><Ellipsis /></IconButton>
    </div>
  </div>;
}

export function DeviceLibrary({ checking, retry }: { checking: boolean; retry: () => void }) {
  const { t, language } = useI18n();
  const saved = useLibrary().filter(e => e.bytes);
  const [remove, setRemove] = useState<Entry>();
  const [message, setMessage] = useState("");
  const [params] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const needle = query.trim().toLocaleLowerCase(language);
  const visible = saved.filter(e => `${e.title} ${e.channel}`.toLocaleLowerCase(language).includes(needle));
  const profile = currentOwner();
  const total = saved.reduce((sum, e) => sum + (e.bytes ?? 0), 0);
  const blocked = remove && (watchingId() === remove.id ? "Close player before removing" : remove.pending || remove.conflict ? "Sync progress before removing" : "");
  return <main className="content">
    <PageHeader title={t("downloadsTitle")} description={profile?.name} />
    <div className="dl-phone-tools">
      {profile && <Link to="/companion?tab=downloads"><Smartphone size={17} /> Phone · {formatBytes(total) || "0 B"}</Link>}
      <Button variant="ghost" leadingIcon={<RefreshCw className={checking ? "spin" : ""} />} disabled={checking} onClick={retry}>Reconnect</Button>
    </div>
    <Alert icon={<CloudOff />}>{profile ? "Offline · Progress will sync when connected." : "Can’t reach the server. Connect to sign in first."}</Alert>
    {message && <p role="alert">{message}</p>}
    <section className="dl-section">
      <SectionHeader title={t("downloadsSectionDone")} />
      {!!saved.length && <div className="dl-library-tools">
        <span>{saved.length} on phone</span>
        <Input size="sm" className="dl-library-search" aria-label={t("downloadsSearch")} placeholder={t("downloadsSearch")} value={query} onChange={event => setQuery(event.target.value)} />
      </div>}
      {!visible.length && <EmptyState compact icon={<HardDriveDownload />} title={query ? t("downloadsNoMatches") : "No videos saved yet"}
        description={query ? undefined : "Connect to your server to save a video."} />}
      <div className="dl-list">{visible.map(entry => <PhoneDownloadRow key={entry.key} entry={entry} offline onMore={() => setRemove(entry)} />)}</div>
    </section>
    <ServerLink />
    <Dialog open={!!remove} onOpenChange={() => setRemove(undefined)} closeLabel="Keep" title="Remove phone copy?"
      footer={<><Button onClick={() => setRemove(undefined)}>Keep</Button><Button disabled={!!blocked} variant="danger" onClick={async () => {
        if (!remove) return;
        try { await removeEntry(remove); setMessage(""); } catch { setMessage("Could not remove the file. Try again."); }
        setRemove(undefined);
      }}>{blocked || "Remove"}</Button></>}>
      <p>{remove?.title}</p><p>The server copy is not affected.</p>
    </Dialog>
  </main>;
}

type WatchData = {
  speed?: string; speeds?: string; commentsEnabled?: boolean; comments?: VideoComment[];
  video?: Summary & Partial<Pick<Video, "description" | "likes" | "channel_playback_speed" | "channel_subscriber_count" |
    "channel_caption_mode" | "channel_caption_language" | "tags" | "is_private" | "local_source">> & { chapters?: VideoChapter[]; creators?: VideoCreator[]; related?: string[] };
  avatar?: boolean; segments?: SponsorSegment[]; settings?: Partial<AppSettings>;
  subtitles?: Omit<VideoSubtitle, "url">[];
};

function useWatchData(id: string, prefix: string) {
  const [data, setData] = useState<WatchData>({});
  useEffect(() => {
    if (!prefix) return;
    const uuid = currentOwner()?.uuid;
    let active: AbortController | undefined;
    const load = async () => {
      active?.abort();
      const request = active = new AbortController();
      try {
        const response = await fetch(`${prefix}watch/${id}`, { cache: "no-store", signal: request.signal });
        if (!response.ok) return;
        const result: WatchData = await response.json();
        if (!request.signal.aborted && uuid === currentOwner()?.uuid) setData(result);
      } catch { /* Missing watch data never blocks local playback. */ }
    };
    void load();
    const stop = listen(message => {
      if (message.uuid === uuid && message.type === "sync" && (message.status === "preferences" || (message.id === id && message.status === "details"))) void load();
    });
    return () => { stop(); active?.abort(); };
  }, [id, prefix]);
  return data;
}

export function DevicePlayer({ entry, offline, handoff }: { entry: Entry; offline: boolean; handoff?: Handoff }) {
  const navigate = useNavigate();
  const { t, language } = useI18n();
  const [params] = useSearchParams();
  const prefix = usePrefix();
  const artwork = useArtwork(entry);
  const { video, speed, speeds, commentsEnabled, comments, segments, avatar, subtitles, settings } = useWatchData(entry.id, prefix);
  const title = video?.title || entry.title;
  const channelTitle = video?.channel_title || entry.channel;
  const channelId = video?.channel_id || entry.channelId || "";
  const creators = (video?.creators?.length ? video.creators : [{ channelId, title: channelTitle, handle: "", isOwner: true,
    subscriberCount: video?.channel_subscriber_count ?? "" }]).map(c => ({ ...c, avatar: c.isOwner && avatar && prefix ? `${prefix}avatar/${entry.id}` : "" }));
  const chapters = useMemo(() => savedChapters(video?.chapters, video?.description), [video]);
  const captions = resolveWatchCaptions({ channelMode: video?.channel_caption_mode, channelLanguage: video?.channel_caption_language,
    playerCc: settings?.player_cc, playerCcLang: resolvePlaybackLanguage(settings?.player_cc_lang, settings?.language ?? language) });
  const tracks = JSON.stringify(subtitles ?? []);
  const subtitleCatalog = useMemo(() => {
    const saved: Omit<VideoSubtitle, "url">[] = JSON.parse(tracks);
    return {
      subtitles: saved.map(track => ({ ...track, url: `${prefix}captions/${entry.id}/${encodeURIComponent(track.lang)}` })),
      available: saved.map(({ lang, label }) => ({ lang, label: label || lang })),
    };
  }, [entry.id, prefix, tracks]);
  const [duration, setDuration] = useState(0);
  const [paused, setPaused] = useState(false);
  const [disabled, setDisabled] = useState(new Set<string>());
  const skips = useMemo(() => savedSponsorSegments(entry.id, segments ?? [], duration), [entry.id, segments, duration]);
  const [feedback, setFeedback] = useState<{ kind: "sponsorblock"; id: number; category: string } | null>(null);
  useEffect(() => {
    if (!feedback) return;
    const timer = setTimeout(() => setFeedback(null), 4200);
    return () => clearTimeout(timer);
  }, [feedback]);
  const [chosenSpeed, setChosenSpeed] = useState<string>();
  const [speedOpen, setSpeedOpen] = useState(false);
  const rate = chosenSpeed ?? normalizePlaybackSpeed(video?.channel_playback_speed ?? speed) ?? "1";
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [serverSwitch, setServerSwitch] = useState<"idle" | "saving" | "failed">("idle");
  const resume = entry.pending ?? entry.base;
  const [mode, setMode] = useState<Handoff>(() => handoff ?? { audio: false, autoplay: !entry.conflict,
    start: params.has("t") && !entry.conflict ? Number(params.get("t")) : resume.position === resume.duration ? 0 : resume.position ?? 0 });
  const screen = useRef<HTMLDivElement>(null);
  const position = useRef(resume.position);
  const player = useRef<LocalPlayerHandle>(null);
  const first = useRef(true);
  const handoffStart = useRef(handoff?.start);
  const last = useRef(0);
  const key = entry.key;
  useLayoutEffect(() => {
    if (isIncognitoMode()) return;
    if (entry.conflict && !offline) player.current?.pauseVideo();
    if (!offline && shouldApplyServerPosition(entry, position.current)) {
      first.current = true;
      handoffStart.current = undefined;
      player.current?.pauseVideo();
      player.current?.seekTo(entry.base.position ?? 0);
    }
    position.current = resume.position;
  }, [entry, offline, resume.position]);
  useEffect(() => {
    let active = true;
    let url: string | undefined;
    if (entry.native) setSource(mediaUrl(entry.id));
    else void playbackFile(entry).then(blob => {
      if (active) setSource(url = URL.createObjectURL(blob));
    }).catch(() => { if (active) setError("File unavailable. Download this video again."); });
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
      void syncLibrary();
    };
  }, [key, prefix]);
  const save = (video: HTMLMediaElement, force = false, seek = false) => {
    if (!video.isConnected || !screen.current?.contains(video)) return;
    if (!paused && !video.paused && !video.seeking && !video.ended && !entry.conflict) {
      const skip = activeSponsorSkip(skips, video.currentTime, disabled);
      if (skip) {
        video.currentTime = skip.segment[1];
        setFeedback({ kind: "sponsorblock", id: Date.now(), category: skip.category });
        return;
      }
    }
    if (isIncognitoMode() || (!force && Date.now() - last.current < 1000) || !video.duration || video.seeking) return;
    if (first.current && video.paused && !video.ended && (!seek || isInitialSeek(video.currentTime, handoffStart.current, position.current))) return;
    last.current = Date.now();
    const watched = video.ended || (!video.paused && reachedWatchThreshold(video.currentTime, video.duration));
    sample(key, video.currentTime, video.duration, watched, first.current);
    first.current = false;
    if (force) void syncLibrary();
  };
  const seek = (seconds: number) => player.current?.seekTo(seconds, true);
  const switchToServer = async (button: HTMLButtonElement) => {
    const media = screen.current?.querySelector<HTMLMediaElement>("video, audio");
    const playback = media && playbackHandoff(media);
    setServerSwitch("saving");
    if (media && !media.paused) {
      // The pause handler records the final position before we check for pending writes.
      await new Promise<void>(resolve => {
        media.addEventListener("pause", () => resolve(), { once: true });
        media.pause();
      });
    }
    const saved = await prepareServerPlayback(entry);
    setServerSwitch(saved ? "idle" : "failed");
    if (!saved || !button.isConnected || button.closest(".phone-dock") || (media && (!media.isConnected || !media.paused))) return;
    const start = isIncognitoMode() ? playback?.start : saved.base.position;
    const timestamp = start && start !== saved.base.duration ? `&t=${Math.floor(start)}` : "";
    navigate(`/watch/${entry.id}?server${timestamp}`, { replace: true, state: { watchAutoplayTransition: playback?.autoplay } });
  };
  const common = { title, channelTitle, artworkUrl: artwork, startSeconds: mode.start, autoplay: mode.autoplay && !entry.conflict,
    playbackRate: Number(rate), keyboardSeekSeconds: Number(settings?.keyboard_seek_seconds) || 5 };
  const toggleMode = (audio: boolean) => {
    const current = player.current;
    if (!current) return;
    const next = { audio, start: current.getCurrentTime(), autoplay: [1, 3].includes(current.getPlayerState()) };
    current.pauseVideo();
    setMode(next);
  };
  const modeProps = { active: mode.audio, available: !!source && !entry.conflict,
    audioLabel: t("playerAudioMode"), videoLabel: t("playerAudioModeExit"), onToggle: toggleMode };
  return <main className="content device-player" data-phone-video={entry.id}>
    <div className="phone-back">
      <Link to="/" replace onClick={event => {
        if (history.state?.idx > 0) { event.preventDefault(); navigate(-1); }
      }}><ArrowLeft />Back</Link>
      {!offline && <Button variant="ghost" disabled={serverSwitch === "saving" || !!entry.conflict}
        onClick={event => void switchToServer(event.currentTarget)}>
        {serverSwitch === "saving" ? "Syncing progress…" : "Use server player"}
      </Button>}
    </div>
    {!offline && serverSwitch === "failed" && entry.pending && !entry.conflict &&
      <p role="status">Couldn’t sync progress. Still using the phone copy. Try again.</p>}
    <div className="watch-layout"><div>
    <div className="watch-player-stage"><div className="cinema-player-wrap"><div className="watch-player-shell">
    <WatchPlayerModeToggle {...modeProps} />
    <div ref={screen} className={`device-screen watch-player watch-player--${mode.audio ? "audio" : "local"}`}
      onDurationChangeCapture={e => setDuration((e.target as HTMLMediaElement).duration)}
      onTimeUpdateCapture={e => save(e.target as HTMLMediaElement)} onPauseCapture={e => save(e.target as HTMLMediaElement, true)}
      onSeekedCapture={e => save(e.target as HTMLMediaElement, true, true)} onEndedCapture={e => save(e.target as HTMLMediaElement, true)}>
      {source && <Suspense fallback={null}>{mode.audio ?
        <AudioModePlayer {...common} ref={player} progressiveSrc={source} retryRemoteSource={false} videoId={entry.id} /> :
        <LocalPlayer {...common} ref={player} fullscreenRef={screen} src={source} exactStart={!!handoff} poster={artwork} chapters={chapters} sbSegments={skips}
          videoId={subtitleCatalog.available.length ? entry.id : undefined} subtitleCatalog={subtitleCatalog}
          ccDefaultOn={captions.defaultOn} ccDefaultLang={captions.language} preferredSubtitleLanguages={[captions.language]}
          subtitleStyle={{ size: Number(settings?.player_sub_size) || 19, color: settings?.player_sub_color || "#ffffff", bg: Number(settings?.player_sub_bg ?? 75) }}
          onError={() => setError("This phone couldn’t play the saved format. Try another format on the server.")} />}</Suspense>}
      {feedback && <WatchPlayerFeedback key={feedback.id} feedback={feedback} keyboardSeekSeconds={common.keyboardSeekSeconds} />}
    </div>
    </div></div></div>
    {error && <p role="alert">{error}</p>}
    <div className="watch-title-row"><h1 className="watch-title">{title}</h1>
      <span className="watch-local-source-icon"><Smartphone size={16} aria-hidden="true" /> Phone</span>
    </div>
    <div className="watch-row">
      <div className="watch-channel"><VideoCreators creators={creators} linkChannels={!!channelId} /></div>
      <div className="watch-actions">
      {video?.liked === 1 && <ThumbsUp size={18} fill="currentColor" aria-label={t("navLiked")} />}
      <WatchPlayerModeToggle placement="actions" {...modeProps} />
      <div className="watch-action-group">
        <WatchSpeedMenu speed={rate} speeds={resolvePlaybackSpeeds(speeds, rate)} open={speedOpen} onOpenChange={setSpeedOpen}
          reset={chosenSpeed != null} onChange={value => { setChosenSpeed(value ?? undefined); setSpeedOpen(false); }} />
      </div>
      </div>
    </div>
    {isIncognitoMode() ? <small>Incognito</small> : entry.syncError && <small>{entry.syncError}</small>}
    <Conflict entry={entry} offline={offline} />
    {!!video?.tags?.length && <div className="watch-tags">{video.tags.map(tag => <TagChip key={`${tag.id}-${tag.source}`} tag={tag} />)}</div>}
    {video && <WatchVideoDescription description={video.description ?? ""} baseUrl={location.origin} videoId={entry.id}
      channelHandles={new Map(creators.filter(c => c.handle).map(c => [c.handle.toLowerCase(), c.channelId]))}
      publishedAt={video.published_at} views={video.views} likes={video.likes} showYouTube={false} />}
    {!!(chapters.length || skips.length || video?.bookmarks?.length || video?.playlists?.length) && <div className="watch-panels">
      <WatchChapterPanel chapters={chapters} onSeek={seek} />
      <WatchSponsorPanel segments={skips} paused={paused} setPaused={setPaused} disabled={disabled} setDisabled={setDisabled} onSeek={seek} />
      {!!video?.bookmarks?.length && <WatchPanel title={t("navBookmarks")}>
        {video.bookmarks.map(b => <button key={b.id} className="sb-segment-row sb-chapter-row" onClick={() => seek(b.position_seconds)}>
          <span className="sb-segment-name">{b.description}</span><span className="sb-time">{clock(b.position_seconds)}</span></button>)}
      </WatchPanel>}
      {!!video?.playlists?.length && <WatchPanel title={t("videoPlaylistsTitle")} className="sb-segments--playlists">
        {video.playlists.map(p => <Link key={p.playlistId} className="watch-playlist-membership-row" to={`/playlist/${encodeURIComponent(p.playlistId)}`}>
          <span className="watch-playlist-membership-copy"><span className="sb-segment-name">{p.title}</span>
            <span className="watch-playlist-membership-channel">{p.channelTitle}</span></span>
          {p.videoCount && <span className="sb-time">{p.videoCount}</span>}</Link>)}
      </WatchPanel>}
    </div>}
    {commentsEnabled && <SavedComments comments={comments} onSeek={seconds => {
      player.current?.seekTo(seconds);
      player.current?.playVideo();
      screen.current?.scrollIntoView({ block: "nearest" });
    }} />}
    </div>
    {settings?.watch_show_related !== "0" && video?.related?.length ? <SavedRelated ids={video.related} /> : null}
    </div>
  </main>;
}