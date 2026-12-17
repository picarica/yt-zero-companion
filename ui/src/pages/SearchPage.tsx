import { useCallback, useEffect, useState } from "react";
import { LocalSearchResults, matchingChannels, SearchVideoResultsSkeleton } from "./LocalSearchResults";
import { Link, useSearchParams } from "react-router-dom";
import { Search, ShieldBan } from "lucide-react";
import { api, type Channel, type ChannelSearchResult, type SearchResult, type Video } from "../api";
import { useI18n } from "../i18n";
import { useDocumentTitle } from "../useDocumentTitle";
import { img } from "../img";
import VideoCard from "../components/VideoCard";
import { STATE_ONLY_FEEDBACK } from "../videoCardKeep";
import { EmptyState, RevealList } from "../components/ui";
import { searchResultVideo } from "../searchResultVideo";

export default function SearchPage({ onPlay, hideExternalSearch = false }: { onPlay: (video: Video) => void; hideExternalSearch?: boolean }) {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const q = params.get("q")?.trim() ?? "";
  useDocumentTitle(q || t("searchTitle"));
  const [videos, setVideos] = useState<Video[]>([]);
  const [localChannels, setLocalChannels] = useState<Channel[]>([]);
  const [ytResults, setYtResults] = useState<SearchResult[]>([]);
  const [ytChannels, setYtChannels] = useState<ChannelSearchResult[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [localLoadingMore, setLocalLoadingMore] = useState(false);
  const [localResultsExpanded, setLocalResultsExpanded] = useState(false);
  const [ytLoading, setYtLoading] = useState(false);

  const reloadLocalVideos = useCallback(() => {
    if (!q) return;
    api.feed({ q, limit: localResultsExpanded ? 100 : 8, status: "all" })
      .then((feed) => setVideos(feed.videos))
      .catch(() => setVideos([]));
  }, [localResultsExpanded, q]);

  const toggleLocalResults = () => {
    if (localResultsExpanded) { setLocalResultsExpanded(false); return; }
    // Expanding may reveal more than the initial page held, so pull the rest.
    setLocalLoadingMore(true);
    api.feed({ q, limit: 100, status: "all" })
      .then((feed) => {
        setVideos(feed.videos);
        setLocalResultsExpanded(true);
      })
      .catch(() => {})
      .finally(() => setLocalLoadingMore(false));
  };

  useEffect(() => {
    if (!q) { setVideos([]); setLocalChannels([]); return; }
    let cancelled = false;
    setLocalResultsExpanded(false);
    setLocalLoading(true);
    Promise.all([
      api.feed({ q, limit: 8, status: "all" }),
      api.channels(),
    ]).then(([feed, channels]) => {
      if (cancelled) return;
      setVideos(feed.videos);
      setLocalChannels(matchingChannels(channels.channels, q));
    }).catch(() => {
      if (!cancelled) { setVideos([]); setLocalChannels([]); }
    }).finally(() => { if (!cancelled) setLocalLoading(false); });
    return () => { cancelled = true; };
  }, [q]);

  useEffect(() => {
    if (!q || hideExternalSearch) { setYtResults([]); setYtChannels([]); return; }
    let cancelled = false;
    setYtLoading(true);
    api.youtubeSearch(q)
      .then((result) => { if (!cancelled) { setYtResults(result.results); setYtChannels(result.channels); } })
      .catch(() => { if (!cancelled) { setYtResults([]); setYtChannels([]); } })
      .finally(() => { if (!cancelled) setYtLoading(false); });
    return () => { cancelled = true; };
  }, [q, hideExternalSearch]);

  if (!q) {
    return <EmptyState icon={<Search />} title={t("searchPlaceholder")} />;
  }

  const localChannelIds = new Set(localChannels.map((channel) => channel.channel_id));
  const youtubeChannels = ytChannels.filter((channel) => !localChannelIds.has(channel.channelId));

  return (
    <div className="search-page">
      <p className="search-info">{t("searchResultsFor")} <b>{q}</b></p>

      <LocalSearchResults query={q} channels={localChannels} videos={videos} loading={localLoading}
        expanded={localResultsExpanded} onToggle={toggleLocalResults} busy={localLoadingMore}
        renderVideo={(video) => <VideoCard key={video.video_id} video={video} onPlay={onPlay} onChanged={reloadLocalVideos} keepAfter={STATE_ONLY_FEEDBACK} searchResultLayout />} />

      {hideExternalSearch && (
        /* Without this the page just stops after the local results, which reads
           as a broken YouTube search rather than a profile restriction. */
        <section className="search-results-section">
          <EmptyState compact icon={<ShieldBan />} title={t("childSearchRestricted")} description={t("childSearchRestrictedHint")} />
        </section>
      )}

      {!hideExternalSearch && (
        <section className="search-results-section">
          {youtubeChannels.length > 0 && (
            <>
              <div className="search-results-header">{t("channels")}</div>
              <RevealList
                key={q}
                items={youtubeChannels}
                listClassName="yt-results-list yt-channel-results-list"
                showMore={t("showMore")}
                showLess={t("showLess")}
                renderRow={(channel) => (
                  <Link key={channel.channelId} className="yt-result-row" to={`/channel/${channel.channelId}`}>
                    {channel.thumbnail ? <img className="yt-search-channel-avatar" src={img(channel.thumbnail)} alt="" loading="lazy" /> : <div className="yt-search-channel-avatar" />}
                    <div className="yt-result-info">
                      <div className="yt-result-title">{channel.title}</div>
                      <div className="yt-result-meta">{[channel.handle, channel.subscriberCount && `${channel.subscriberCount} ${t("subscribers")}`, channel.videoCount].filter(Boolean).join(" · ")}</div>
                    </div>
                  </Link>
                )}
              />
            </>
          )}
          <div className="search-results-header">{t("youtubeResults")}</div>
          {ytLoading ? <SearchVideoResultsSkeleton count={4} /> : ytResults.length === 0 ? null : (
            <div className="search-local-video-list">
              {ytResults.map((result) => (
                <VideoCard
                  key={result.videoId}
                  video={searchResultVideo(result)}
                  onPlay={onPlay}
                  onChanged={reloadLocalVideos}
                  searchResultLayout
                  allowReject={false}
                  allowMarkWatched={false}
                  processing={false}
                />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
