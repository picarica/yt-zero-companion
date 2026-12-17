import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search } from "lucide-react";
import { SelectMenu } from "../components/ui";
import type { Channel } from "../api";
import { img } from "../img";
import { useI18n } from "../i18n";
import "./SubscriptionsPage.css";

type SubscriptionSort = "name-asc" | "name-desc" | "latest-video" | "subscribed-recent" | "subscribers-desc" | "videos-desc";

function subscriberNumber(value: string | null | undefined): number {
  if (!value) return 0;
  const normalized = value.replace(",", ".").replace(/\s/g, "");
  const match = normalized.match(/([\d.]+)([KMB])/i);
  if (!match) return Number(normalized.replace(/[^\d.]/g, "")) || 0;
  const multiplier = match[2].toUpperCase() === "B" ? 1_000_000_000 : match[2].toUpperCase() === "M" ? 1_000_000 : 1_000;
  return Number(match[1]) * multiplier || 0;
}

export function useSubscriptionFilters(channels: Channel[]) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SubscriptionSort>(() => {
    const stored = sessionStorage.getItem("subscriptionSort");
    return stored === "name-desc" || stored === "latest-video" || stored === "subscribed-recent" || stored === "subscribers-desc" || stored === "videos-desc" ? stored : "name-asc";
  });
  // Intentionally not persisted (unlike sort): a forgotten tag filter would
  // silently hide newly-followed channels that have no tags yet, making them
  // look "missing" from subscriptions. Always start unfiltered.
  const [selectedTags, setSelectedTags] = useState<number[]>([]);
  const filteredChannels = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = channels.filter((ch) => {
      const title = (ch.title || "").toLowerCase();
      const id = ch.channel_id.toLowerCase();
      const matchesQuery = !q || title.includes(q) || id.includes(q);
      const matchesTags = selectedTags.length === 0 || ch.tags.some((tag) => selectedTags.includes(tag.id));
      return matchesQuery && matchesTags;
    });
    return filtered.sort((a, b) => {
      if (sort === "name-desc") return (b.title || b.channel_id).localeCompare(a.title || a.channel_id);
      if (sort === "latest-video") return (b.latest_video_at || "").localeCompare(a.latest_video_at || "") || (a.title || "").localeCompare(b.title || "");
      if (sort === "subscribed-recent") return (b.subscribed_at || "").localeCompare(a.subscribed_at || "") || (a.title || "").localeCompare(b.title || "");
      if (sort === "subscribers-desc") return subscriberNumber(b.subscriber_count) - subscriberNumber(a.subscriber_count) || (a.title || "").localeCompare(b.title || "");
      if (sort === "videos-desc") return (b.video_count ?? 0) - (a.video_count ?? 0) || (a.title || "").localeCompare(b.title || "");
      return (a.title || a.channel_id).localeCompare(b.title || b.channel_id);
    });
  }, [channels, query, selectedTags, sort]);

  const toggleTag = (id: number) => {
    setSelectedTags((current) => current.includes(id) ? current.filter((tagId) => tagId !== id) : [...current, id]);
  };

  const clearTagFilters = () => {
    setSelectedTags([]);
  };

  return { query, setQuery, sort, setSort, selectedTags, setSelectedTags, filteredChannels, toggleTag, clearTagFilters };
}

export function SubscriptionToolbar({ query, setQuery, sort, setSort }: ReturnType<typeof useSubscriptionFilters>) {
  const { t } = useI18n();
  return <div className="subs-toolbar">
    <div className="subs-search">
      <Search size={16} />
      <input
        value={query}
        aria-label={t("searchChannelPlaceholder")} placeholder={t("searchChannelPlaceholder")}
        onChange={(e) => setQuery(e.target.value)}
      />
    </div>
    <SelectMenu
      className="subs-sort"
      value={sort}
      label={t("subscriptionSort")}
      options={[
        { value: "name-asc", label: t("subscriptionSortNameAsc") },
        { value: "name-desc", label: t("subscriptionSortNameDesc") },
        { value: "latest-video", label: t("subscriptionSortLatestVideo") },
        { value: "subscribed-recent", label: t("subscriptionSortRecentlyAdded") },
        { value: "subscribers-desc", label: t("subscriptionSortSubscribers") },
        { value: "videos-desc", label: t("subscriptionSortVideos") },
      ] as const}
      onChange={(next: SubscriptionSort) => {
        setSort(next);
        sessionStorage.setItem("subscriptionSort", next);
      }}
    />
  </div>;
}

export function SubscriptionChannel({ channel: ch, to = `/channel/${ch.channel_id}`, status }: {
  channel: Channel; to?: string | null; status?: string;
}) {
  const { t } = useI18n();
  const title = ch.title || ch.channel_id;
  const body = <>
    {ch.thumbnail ? (
      <img className="subs-card-avatar" src={img(ch.thumbnail)} alt="" loading="lazy" />
    ) : (
      <div className="subs-card-avatar subs-card-avatar-fallback">
        {title.charAt(0).toUpperCase()}
      </div>
    )}
    <div className="subs-card-body">
      <div className="subs-card-title">{title}</div>
      {ch.subscriber_count && <div className="subs-card-meta">{ch.subscriber_count} {t("subscribers")}</div>}
      {status && <div className="subs-card-meta">{status}</div>}
    </div>
  </>;
  return to ? <Link to={to} className="subs-card-main">{body}</Link> : <div className="subs-card-main">{body}</div>;
}
