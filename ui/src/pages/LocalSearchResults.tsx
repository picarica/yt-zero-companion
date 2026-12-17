import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Channel } from "../api";
import { useI18n } from "../i18n";
import { img } from "../img";
import { DelayedSkeleton } from "../components/LoadingState";
import { RevealList } from "../components/ui";
import "./SearchPage.css";

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function SearchChannelSkeleton() {
  return (
    <DelayedSkeleton>
      <div className="yt-results-list yt-channel-results-list" aria-hidden="true">
        <div className="yt-result-row">
          <div className="skeleton yt-search-channel-avatar" />
          <div className="yt-result-info">
            <div className="skeleton skeleton-line skeleton-line-title search-skeleton-title" />
            <div className="skeleton skeleton-line skeleton-line-channel search-skeleton-meta" />
          </div>
        </div>
      </div>
    </DelayedSkeleton>
  );
}

export function SearchVideoResultsSkeleton({ count }: { count: number }) {
  const { t } = useI18n();
  return (
    <DelayedSkeleton>
      <div className="search-local-video-list" aria-label={t("loading")}>
        {Array.from({ length: count }, (_, index) => (
          <div className="search-result-skeleton" aria-hidden="true" key={index}>
            <div className="skeleton search-result-skeleton-thumb" />
            <div className="search-result-skeleton-body">
              <div className="skeleton skeleton-line skeleton-line-title" />
              <div className="skeleton skeleton-line skeleton-line-title short" />
              <div className="skeleton skeleton-line skeleton-line-meta" />
              <div className="search-result-skeleton-channel">
                <div className="skeleton skeleton-avatar search-result-skeleton-avatar" />
                <div className="skeleton skeleton-line skeleton-line-channel" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </DelayedSkeleton>
  );
}

export function matchingChannels(channels: Channel[], query: string) {
  const needle = normalizeSearchText(query);
  return channels.filter(channel => [channel.title, channel.channel_id, channel.handle, channel.description]
    .some(field => normalizeSearchText(field ?? "").includes(needle)));
}

export function LocalSearchResults<T>({ query, channels, videos, renderVideo, loading, expanded, onToggle, busy }: {
  query: string; channels: Channel[]; videos: T[]; renderVideo: (video: T) => ReactNode;
  loading?: boolean; expanded?: boolean; onToggle?: () => void; busy?: boolean;
}) {
  const { t } = useI18n();
  if (!loading && !channels.length && !videos.length) return null;
  return <section className="search-results-section search-results-section--local">
    {(loading || channels.length > 0) && <>
    <div className="search-results-header">{t("localSearchChannels")}</div>
    {loading ? <div className="search-channel-loading"><SearchChannelSkeleton /></div> : (
      <RevealList
        key={query}
        items={channels}
        listClassName="yt-results-list yt-channel-results-list"
        showMore={t("showMore")}
        showLess={t("showLess")}
        renderRow={(channel) => (
          <Link key={channel.channel_id} className="yt-result-row" to={`/channel/${channel.channel_id}`}>
            {channel.thumbnail ? <img className="yt-search-channel-avatar" src={img(channel.thumbnail)} alt="" loading="lazy" /> : <div className="yt-search-channel-avatar yt-search-channel-avatar--fallback">{channel.title.charAt(0).toUpperCase()}</div>}
            <div className="yt-result-info">
              <div className="yt-result-title">{channel.title}</div>
              <div className="yt-result-meta">{[channel.subscriber_count && `${channel.subscriber_count} ${t("subscribers")}`, ...channel.tags.map((tag) => tag.name)].filter(Boolean).join(" · ")}</div>
            </div>
          </Link>
        )}
      />
    )}
    </>}

    {(loading || videos.length > 0) && <div className="search-local-videos-section">
    <div className="search-results-header">{t("localSearchVideos")}</div>
    {loading ? <SearchVideoResultsSkeleton count={3} /> : (
      <RevealList
        items={videos}
        listClassName="search-local-video-list"
        showMore={t("showMore")}
        showLess={t("showLess")}
        expanded={expanded}
        onToggle={onToggle}
        busy={busy}
        renderRow={renderVideo}
      />
    )}
    </div>}
  </section>;
}
