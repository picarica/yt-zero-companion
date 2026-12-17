import { useEffect, useState } from "react";
import { Link, useMatch, useNavigate, useSearchParams } from "react-router-dom";
import { RefreshCw, Search, Settings, Users } from "lucide-react";
import { useI18n } from "../i18n";
import type { Channel } from "../api";
import { readGridSize } from "../gridSize";
import { parseVideoCardSize } from "../videoCardSize";
import { FeedChannels, FeedSections, type AvatarChannel } from "../pages/FeedSections";
import { FeedToolbar, useFeedFilters } from "../pages/FeedToolbar";
import { Button, EmptyState, IconButton, Input, PageHeader } from "../components/ui";
import TagFilterBar from "../components/TagFilterBar";
import TagChip from "../components/TagChip";
import { SubscriptionChannel, SubscriptionToolbar, useSubscriptionFilters } from "../pages/SubscriptionList";
import { LocalSearchResults, matchingChannels } from "../pages/LocalSearchResults";
import VideoCard from "../components/VideoCard";
import { VideoThumbnail, watchProgress } from "../components/VideoThumbnail";
import { formatWatchTime } from "../pages/watchRuntime";
import { currentOwner, useLibrary, type Entry } from "./library";
import { listen, usePrefix } from "./native";
import { destinations, type Tab } from "./preferences";
import { offlineEntries, savedFeedRows, savedVideo, type Catalog, type SavedVideo, type Summary } from "./offlineCatalog";
import { savedFeedPreferences } from "./feedSnapshot";
import { useArtwork } from "./useArtwork";

function useSavedChannels(enabled: boolean, catalog: Catalog) {
  const prefix = usePrefix();
  const [channels, setChannels] = useState<Channel[]>([]);
  useEffect(() => {
    if (!prefix || !enabled) return;
    const abort = new AbortController();
    const load = () => void fetch(prefix + "channels", { cache: "no-store", signal: abort.signal }).then(r => r.json()).then(data => {
      if (!abort.signal.aborted && Array.isArray(data.channels)) setChannels(data.channels);
    }).catch(() => {});
    load();
    const stop = listen(m => { if (m.uuid === currentOwner()?.uuid && m.type === "sync" && m.status === "channels") load(); });
    return () => { abort.abort(); stop(); };
  }, [enabled, prefix]);
  const avatars = new Map(Object.entries(catalog).filter(([, info]) => info.avatar).map(([id, info]) => [info.channel_id, `${prefix}avatar/${id}`]));
  return channels.filter(ch => ch.followed !== 0).map(ch => ({ ...ch, tags: ch.tags ?? [], thumbnail: avatars.get(ch.channel_id) ?? "" }));
}

function OfflineSubscriptions({ channels, saved, retry, checking }: { channels: Channel[]; saved: SavedVideo[]; retry: () => void; checking: boolean }) {
  const { t } = useI18n();
  const filters = useSubscriptionFilters(channels);
  const tags = [...new Map(channels.flatMap(ch => ch.tags.map(tag => [tag.id, tag] as const))).values()];
  return <main className="content">
    <PageHeader className="phone-list-header" title={t("subscriptions")} description={`Offline · ${t("followedChannelsCount", { n: channels.length })}`}
      actions={<IconButton label="Reconnect" disabled={checking} icon={<RefreshCw />} onClick={retry} />} />
    <SubscriptionToolbar {...filters} />
    <TagFilterBar tags={tags.filter(tag => !tag.hidden_from_filters)} selected={filters.selectedTags} onToggle={filters.toggleTag} onClearAll={filters.clearTagFilters} />
    {!filters.filteredChannels.length && <EmptyState icon={<Users />} title={channels.length ? t("noMatchingChannels") : "Connect to sync subscriptions"}
      action={channels.length ? <Button onClick={() => { filters.setQuery(""); filters.clearTagFilters(); }}>{t("clearFilters")}</Button> : undefined} />}
    <div className="subs-grid">{filters.filteredChannels.map(ch => {
      const copies = saved.filter(v => v.channel_id ? v.channel_id === ch.channel_id : v.channel_title === ch.title);
      const to = !copies.length ? null : copies[0].channel_id ? `/channel/${encodeURIComponent(ch.channel_id)}` : `/search?q=${encodeURIComponent(ch.title)}`;
      return <div key={ch.channel_id} className="subs-card">
        <div className="subs-card-head"><SubscriptionChannel channel={ch} to={to} status={copies.length ? `${copies.length} on phone` : "No phone copies"} /></div>
        {!!ch.tags.length && <div className="subs-card-tags-list">{ch.tags.map(tag => <TagChip key={tag.id} tag={tag} />)}</div>}
      </div>;
    })}</div>
  </main>;
}

function SavedCard({ video, info, page, arrival }: { video: SavedVideo; info?: Summary; page?: Tab; arrival?: boolean }) {
  const navigate = useNavigate();
  const thumbnail = useArtwork(video.entry);
  const href = `/watch/${video.video_id}?phone`;
  const card = <VideoCard video={{ ...video, thumbnail }} readOnly showWatchProgress processing={false}
    searchResultLayout={page === "/search"} showFoundTime={arrival} onPlay={() => navigate(href)} onChanged={() => {}} />;
  if (page !== "/bookmarks" && page !== "/followed-playlists") return card;
  return <div>
    {card}
    {page === "/bookmarks" && info?.bookmarks?.map(b => <Link key={b.id} to={`${href}&t=${b.position_seconds}`}>{formatWatchTime(b.position_seconds)} {b.description}</Link>)}
    {page === "/followed-playlists" && info?.playlists?.map(p => <Link key={p.playlistId} to={`/playlist/${encodeURIComponent(p.playlistId)}`}>{p.title}</Link>)}
  </div>;
}

function SavedHome({ saved, retry, checking }: { saved: SavedVideo[]; retry: () => void; checking: boolean }) {
  const { t, timeZone } = useI18n();
  const [snapshot] = useState(() => savedFeedPreferences(currentOwner()?.uuid));
  const { options, cardSize, hiddenTags } = snapshot;
  const tags = new Map(saved.flatMap(v => v.tags.map(tag => [tag.id, tag] as const)));
  const filters = useFeedFilters([...tags.values()]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(tag => ({ ...tag, hidden_from_filters: Number(hiddenTags.has(tag.id)) })));
  const { selectedTags, showAll } = filters;
  const rows = savedFeedRows(saved, options, { ...snapshot, selectedTags, showAll });
  const channels = new Map<string, AvatarChannel>();
  if (options.showTopChannels) for (const v of saved) {
    if (!v.channel_id || channels.has(v.channel_id)) continue;
    if (selectedTags.length && !v.tags.some(tag => tag.source === "channel" && selectedTags.includes(tag.id))) continue;
    channels.set(v.channel_id, { channel_id: v.channel_id, title: v.channel_title,
      thumbnail: v.channel_thumbnail ?? "", subscriber_count: v.channel_subscriber_count });
  }
  const order = selectedTags.length || !snapshot.channels ? [...channels.keys()] : snapshot.channels;
  return <div style={cardSize ? { "--video-card-min": `${parseVideoCardSize(cardSize)}px` } as React.CSSProperties : undefined}>
    <FeedToolbar filters={filters} refresh={retry} refreshing={checking} label="Reconnect" />
    <FeedChannels channels={order.flatMap(id => channels.get(id) ?? [])} />
    <FeedSections rows={rows} options={options} gridSize={readGridSize()} timeZone={timeZone}
      renderCard={(video, section) => <SavedCard video={video} arrival={section === "grid" && options.feedSort === "arrival"} />}
      empty={saved.length > 0 && !rows.inProgress.length && <div className="device-empty">
        <h2>{selectedTags.length ? t("feedEmptyNoTagMatchTitle") : "No new videos"}</h2><Link to="/downloads">All phone downloads</Link>
      </div>} />
  </div>;
}

function RelatedItem({ entry }: { entry: Entry }) {
  const src = useArtwork(entry);
  const progress = entry.pending ?? entry.base;
  return <Link className="related-item" to={`/watch/${entry.id}?phone`}>
    <div className="related-thumb-shell"><VideoThumbnail src={src} watched={false} progress={watchProgress(progress.position, progress.duration)} variant="related" loading="lazy" /></div>
    <div className="related-item-info"><div className="r-title">{entry.title}</div><div className="r-meta">{entry.channel}</div></div>
  </Link>;
}

export function SavedRelated({ ids }: { ids: string[] }) {
  const { t } = useI18n();
  const items = useLibrary();
  const related = items.filter(e => e.bytes && ids.includes(e.id) && !(e.pending ?? e.base).watched)
    .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (!related.length) return null;
  return <aside><h2 className="related-title">{t("moreLikeThis")}</h2>
    {related.map(e => <RelatedItem key={e.key} entry={e} />)}</aside>;
}

export function OfflineFeed({ page, retry, checking }: { page: Tab; retry: () => void; checking: boolean }) {
  const { t } = useI18n();
  const prefix = usePrefix();
  const items = useLibrary();
  const [catalog, setCatalog] = useState<Catalog>({});
  const channels = useSavedChannels(page === "/subscriptions" || page === "/search", catalog);
  const [params] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") ?? "");
  const channel = useMatch("/channel/:id")?.params.id;
  const playlist = useMatch("/playlist/:id")?.params.id;
  useEffect(() => {
    if (!prefix) return;
    const uuid = currentOwner()?.uuid;
    let active: AbortController | undefined;
    const load = async () => {
      active?.abort();
      const request = active = new AbortController();
      try {
        const response = await fetch(prefix + "catalog", { cache: "no-store", signal: request.signal });
        if (!response.ok) return;
        const data = await response.json();
        if (!request.signal.aborted && uuid === currentOwner()?.uuid) setCatalog(data);
      } catch { /* Older copies still have titles, channels and progress. */ }
    };
    void load();
    const stop = listen(m => { if (m.uuid === uuid && m.type === "sync" && (m.status === "done" || m.status === "details")) void load(); });
    return () => { stop(); active?.abort(); };
  }, [prefix]);
  const home = page === "/" && !channel;
  const videos = offlineEntries(items, catalog, page, query, channel, playlist);
  const first = videos[0];
  const info = first && catalog[first.id];
  const heading = channel ? info?.channel_title || first?.channel : playlist ? info?.playlists?.find(p => p.playlistId === playlist)?.title : undefined;
  const saved = videos.map(entry => savedVideo(entry, catalog[entry.id], prefix));
  if (page === "/subscriptions") return <OfflineSubscriptions channels={channels} saved={saved} retry={retry} checking={checking} />;
  if (page === "/search") {
    const q = query.trim();
    const matching = q ? matchingChannels(channels, q).filter(ch => items.some(item => item.bytes && (catalog[item.id]?.channel_id || item.channelId) === ch.channel_id)) : [];
    return <main className="content"><div className="search-page">
      <PageHeader className="phone-list-header" title={t("searchTitle")} description="Offline · On this phone" actions={<IconButton label="Reconnect" disabled={checking} icon={<RefreshCw />} onClick={retry} />} />
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search" placeholder={t("searchPlaceholder")} />
      {q && <p className="search-info">{t("searchResultsFor")} <b>{q}</b></p>}
      <LocalSearchResults key={q} query={q} channels={matching} videos={saved} renderVideo={video => <SavedCard key={video.entry.key} video={video} page={page} />} />
      {!matching.length && !saved.length && <EmptyState icon={<Search />} title={q ? "No matching videos" : "No saved videos here"} action={<Link to="/downloads">Downloads</Link>} />}
    </div></main>;
  }
  return <main className={home ? "content phone-feed" : "device-library phone-feed"}>
    <header>
      <h1>{heading || destinations[page]}</h1>
      <Link to="/search" aria-label="Search"><Search /></Link>
      <Link to="/companion" aria-label="Companion settings"><Settings /></Link>
      {!home && <IconButton variant="ghost" label="Reconnect" disabled={checking} icon={<RefreshCw />} onClick={retry} />}
    </header>
    {home ? <SavedHome saved={saved} retry={retry} checking={checking} /> : <div className="video-grid">{saved.map(video =>
      <SavedCard key={video.entry.key} video={video} info={catalog[video.video_id]} page={page} />)}</div>}
    {!videos.length && <div className="device-empty"><h2>{query ? "No matching videos" : "No saved videos here"}</h2>
      <p>Only videos saved on this phone are available offline.</p><Link to="/downloads">Downloads</Link></div>}
  </main>;
}