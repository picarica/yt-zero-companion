import { useCallback, useEffect, useRef, useState } from "react";
import { emit, subscribe } from "../events";
import { ArrowRight, Inbox, Plus, Upload } from "lucide-react";
import { api, type Tag, type Video } from "../api";
import { useI18n } from "../i18n";
import { useDocumentTitle } from "../useDocumentTitle";
import ChildTimeRequestBanner from "../components/ChildTimeRequestBanner";
import ChildDownloadRequestBanner from "../components/ChildDownloadRequestBanner";
import EmptyArt from "../components/illustrations/EmptyArt";
import { currentOwner } from "../device/library";
import { rememberFeed } from "../device/feedSnapshot";
import { FeedToolbar, useFeedFilters } from "./FeedToolbar";
import VideoCard from "../components/VideoCard";
import { keepsCard, videoAfterFeedback, WATCHED_FEEDBACK, type CardFeedback } from "../videoCardKeep";
import { VideoGridSkeleton } from "../components/LoadingState";
import { readGridSize } from "../gridSize";
import { Button, ButtonLink, EmptyState } from "../components/ui";
import type { PlaybackQueueContext, PlayVideo } from "../playbackQueue";
import { filterChannelsByTags } from "./feedChannelFilter";
import { feedVideosAfterFeedback, shelfVideosAfterFeedback } from "./feedCardFeedback";
import { FeedChannels, FeedSections, type AvatarChannel } from "./FeedSections";
import type { FeedOptions } from "./feedLayout";

/**
 * Last Scheduled and Continue watching shelves seen in this app session. Returning to the feed
 * shows them at once while a fresh request runs in the background. Switching profiles reloads
 * the app, so the cache never carries one profile's shelves into another.
 */
const shelfCache: { queued: Video[] | null; inProgress: Video[] | null } = { queued: null, inProgress: null };

function FeedOnboarding() {
  const { t } = useI18n();
  return (
    <section className="feed-onboarding">
      <div className="feed-onboarding-icon"><Inbox /></div>
      <div className="feed-onboarding-copy">
        <span className="feed-onboarding-eyebrow">YT Zero</span>
        <h1>{t("feedOnboardingTitle")}</h1>
        <p>{t("feedOnboardingDescription")}</p>
      </div>
      <div className="feed-onboarding-actions">
        <ButtonLink variant="primary" to="/subscriptions" leadingIcon={<Plus size={16} />}>{t("feedOnboardingAddChannels")}</ButtonLink>
        <ButtonLink to="/import" leadingIcon={<Upload size={16} />}>{t("feedOnboardingImportTakeout")}</ButtonLink>
      </div>
      <div className="feed-onboarding-steps" aria-label={t("feedOnboardingHowItWorks")}>
        <div><span className="feed-onboarding-step-number">1</span><p>{t("feedOnboardingStepOne")}</p></div>
        <ArrowRight aria-hidden="true" />
        <div><span className="feed-onboarding-step-number">2</span><p>{t("feedOnboardingStepTwo")}</p></div>
        <ArrowRight aria-hidden="true" />
        <div><span className="feed-onboarding-step-number">3</span><p>{t("feedOnboardingStepThree")}</p></div>
      </div>
    </section>
  );
}

function ChannelAvatarRow({ selectedTags }: { selectedTags: number[] }) {
  const [channels, setChannels] = useState<AvatarChannel[]>([]);

  useEffect(() => {
    let active = true;
    const loadChannels = async () => {
      const uuid = currentOwner()?.uuid;
      const next = selectedTags.length === 0
        ? (await api.topChannels()).channels
        : filterChannelsByTags((await api.channels()).channels, selectedTags);
      if (!active) return;
      setChannels(next);
      if (uuid && uuid === currentOwner()?.uuid && !selectedTags.length) rememberFeed(uuid, { channels: next.map(c => c.channel_id) });
    };
    void loadChannels().catch(() => {});
    const unsubscribe = subscribe("channels-changed", () => { void loadChannels().catch(() => {}); });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [selectedTags]);

  return <FeedChannels channels={channels} />;
}

export default function FeedPage({
  onPlay,
  showToast,
  options,
}: {
  onPlay: PlayVideo;
  showToast: (m: string) => void;
  options: FeedOptions;
}) {
  const { feedSort, keepWatchedInFeed, showTopChannels } = options;
  const { t, timeZone } = useI18n();
  useDocumentTitle();
  const [videos, setVideos] = useState<Video[]>([]);
  const [queued, setQueued] = useState<Video[]>(() => shelfCache.queued ?? []);
  const [inProgress, setInProgress] = useState<Video[]>(() => shelfCache.inProgress ?? []);
  useEffect(() => { shelfCache.queued = queued; }, [queued]);
  useEffect(() => { shelfCache.inProgress = inProgress; }, [inProgress]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [uuid] = useState(() => currentOwner()?.uuid);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const filters = useFeedFilters(tags, () => { setLoading(true); setPage(0); });
  const { selectedTags, showAll, clearTags } = filters;
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const [gridSize] = useState(readGridSize);
  const [hasSubscriptions, setHasSubscriptions] = useState<boolean | null>(null);
  const [subscriptionStateLoading, setSubscriptionStateLoading] = useState(true);
  // Gates the full "start from scratch" walkthrough — separate from
  // hasSubscriptions so a profile with nothing followed yet, on an instance
  // that already has channels/videos (another profile, an import), gets a
  // lighter nudge instead of being told to start from zero.
  const [instanceHasData, setInstanceHasData] = useState<boolean | null>(null);
  const [enteringFeedVideoId, setEnteringFeedVideoId] = useState<string | null>(null);
  // Order of each card in the batch the last infinite-scroll page appended; those cards fade in.
  const [appearingOrder, setAppearingOrder] = useState<ReadonlyMap<string, number>>(() => new Map());
  const loadMoreRef = useRef<HTMLButtonElement>(null);
  const enteringFeedTimerRef = useRef<number | null>(null);

  // Only the plain chronological feed grid gets a feed-context marker — the
  // queued/in-progress rows are different lists, so "next" there wouldn't
  // match what /feed/adjacent (and thus the autoplay setting) expects.
  const handleFeedPlay = useCallback((v: Video) => onPlay(v, {
    version: 1,
    kind: "feed",
    tags: selectedTags,
    showAll,
    sort: feedSort,
  }), [onPlay, selectedTags, showAll, feedSort]);

  useEffect(() => () => {
    if (enteringFeedTimerRef.current !== null) window.clearTimeout(enteringFeedTimerRef.current);
  }, []);

  const cardFeedbackRef = useRef(new Map<string, CardFeedback>());

  const load = useCallback(async (requestedPage = page) => {
    if (requestedPage === 0) setLoading(true);
    else setLoadingMore(true);
    try {
      const feed = await api.feed({ tags: selectedTags, page: requestedPage, show_all: showAll, sort: feedSort });
      const rows = feedVideosAfterFeedback(feed.videos, cardFeedbackRef.current, keepWatchedInFeed);
      setVideos((prev) => (requestedPage === 0 ? rows : [...prev, ...rows]));
      setAppearingOrder(requestedPage === 0 ? new Map() : new Map(rows.map((video, index) => [video.video_id, index])));
      setHasMore(feed.videos.length === 40);
      setLoading(false);
    } finally {
      setLoadingMore(false);
    }
  }, [selectedTags, page, showAll, feedSort, keepWatchedInFeed]);

  useEffect(() => {
    load().catch(console.error);
  }, [load]);

  const loadTags = useCallback(() => api.tags().then(({ tags }) => {
    setTags(tags);
    if (uuid && uuid === currentOwner()?.uuid) rememberFeed(uuid, { hiddenTags: tags.filter(t => t.hidden_from_filters).map(t => t.id) });
  }).catch(console.error), [uuid]);

  const loadQueued = useCallback(() =>
    api.watchlist().then((r) => setQueued(shelfVideosAfterFeedback(r.videos, cardFeedbackRef.current))).catch(console.error), []);

  const applyProgress = useCallback(({ videos }: { videos: Video[] }) => {
    const rows = shelfVideosAfterFeedback(videos, cardFeedbackRef.current).filter(v => v.is_short !== 1);
    setInProgress(rows);
    if (uuid && uuid === currentOwner()?.uuid) rememberFeed(uuid, { progress: rows.map(v => v.video_id), progressAt: Date.now() });
  }, [uuid]);
  const loadInProgress = useCallback(() => api.inProgress().then(applyProgress).catch(console.error), [applyProgress]);

  useEffect(() => {
    loadTags();
    loadQueued();
    loadInProgress();
  }, [loadTags, loadQueued, loadInProgress]);

  const loadSubscriptionState = useCallback(() => {
    setSubscriptionStateLoading(true);
    return api.subscriptionState().then((r) => {
      setHasSubscriptions(r.has_subscriptions);
      setInstanceHasData(r.instance_has_data);
      setSubscriptionStateLoading(false);
    }).catch(console.error);
  }, []);

  useEffect(() => {
    loadSubscriptionState();
    return subscribe("channels-changed", loadSubscriptionState);
  }, [loadSubscriptionState]);

  useEffect(() => subscribe("tags-changed", loadTags), [loadTags]);
  useEffect(() => subscribe("queue-changed", loadQueued), [loadQueued]);

  // Infinite scroll
  useEffect(() => {
    const el = loadMoreRef.current;
    if (!el || !hasMore) return;
    const obs = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setPage((p) => p + 1); },
      { rootMargin: "200px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [hasMore, videos]);

  const refresh = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    emit("feed-refresh-started");
    setRefreshing(true);
    try {
      const r = await api.refresh();
      showToast(t("refreshed", { channels: r.channels, added: r.added }));
      setLoading(true);
      setPage(0);
      await Promise.all([load(0), loadInProgress()]);
    } catch (e) {
      showToast(`${t("refreshError")} ${e instanceof Error ? e.message : e}`);
    } finally {
      refreshingRef.current = false;
      emit("feed-refresh-finished");
      setRefreshing(false);
    }
  }, [load, loadInProgress, showToast, t]);

  const reloadView = useCallback(async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    emit("feed-refresh-started");
    setLoading(true);
    setPage(0);
    try {
      await Promise.all([
        load(0),
        loadTags(),
        loadQueued(),
        loadInProgress(),
        loadSubscriptionState(),
      ]);
    } catch (error) {
      console.error(error);
    } finally {
      refreshingRef.current = false;
      emit("feed-refresh-finished");
    }
  }, [load, loadTags, loadQueued, loadInProgress, loadSubscriptionState]);

  useEffect(() => subscribe("feed-view-reload-requested", () => { void reloadView(); }), [reloadView]);

  // A profile that keeps watched videos in the feed sees the card stay in place, marked watched,
  // with the full progress bar the watched appearance setting already draws.
  const handleFeedCardChanged = (videoId?: string, feedback?: CardFeedback) => {
    if (videoId && feedback) {
      cardFeedbackRef.current.set(videoId, feedback);
      setQueued((current) => current.filter((video) => video.video_id !== videoId));
      setInProgress((current) => current.filter((video) => video.video_id !== videoId));
    }
    if (videoId && feedback && keepWatchedInFeed && keepsCard(WATCHED_FEEDBACK, feedback)) {
      setVideos((current) => current.map((video) => video.video_id === videoId
        ? videoAfterFeedback(video, feedback)
        : video));
    } else if (videoId) {
      setVideos((current) => current.filter((video) => video.video_id !== videoId));
    }
    loadQueued();
    loadInProgress();
  };

  const handleInProgressChanged = (videoId?: string, feedback?: CardFeedback) => {
    if (!videoId) return;
    if (feedback) cardFeedbackRef.current.set(videoId, feedback);
    setInProgress((current) => current.filter((video) => video.video_id !== videoId));
    setQueued((current) => current.filter((video) => video.video_id !== videoId));
    loadQueued();

    // Both finishing and un-finishing a video take it out of Continue watching. It returns to the
    // chronological grid below either as unwatched again, or — for a profile that keeps watched
    // videos — marked watched.
    const returningFeedback = feedback === "unwatched" || (keepWatchedInFeed && feedback === "watched") ? feedback : null;
    if (!returningFeedback) {
      setVideos((current) => current.filter((video) => video.video_id !== videoId));
      loadInProgress();
      return;
    }

    api.inProgress().then((result) => {
      setVideos((current) => current.map((video) => video.video_id === videoId
        ? videoAfterFeedback(video, returningFeedback)
        : video));
      setEnteringFeedVideoId(videoId);
      applyProgress(result);
      if (enteringFeedTimerRef.current !== null) window.clearTimeout(enteringFeedTimerRef.current);
      enteringFeedTimerRef.current = window.setTimeout(() => setEnteringFeedVideoId(null), 800);
    }).catch(console.error);
  };

  const inProgressQueue: PlaybackQueueContext = { version: 1, kind: "in-progress" };
  const dueQueuedQueue: PlaybackQueueContext = { version: 1, kind: "watchlist", sort: "schedule", dueOnly: true };
  const renderFeedCard = (v: Video) => (
    <VideoCard
      key={v.video_id}
      video={v}
      onPlay={handleFeedPlay}
      onChanged={handleFeedCardChanged}
      keepAfter={keepWatchedInFeed ? WATCHED_FEEDBACK : undefined}
      entering={v.video_id === enteringFeedVideoId}
      appearOrder={appearingOrder.get(v.video_id)}
      showFoundTime={feedSort === "arrival"}
    />
  );

  if (!loading && !subscriptionStateLoading && instanceHasData === false) {
    return (
      <>
        <ChildTimeRequestBanner />
        <ChildDownloadRequestBanner />
        <FeedOnboarding />
      </>
    );
  }

  return (
    <>
      <ChildTimeRequestBanner />
      <ChildDownloadRequestBanner />
      <FeedToolbar filters={filters} refresh={refresh} refreshing={refreshing} />

      {showTopChannels && <ChannelAvatarRow selectedTags={selectedTags} />}

      <FeedSections
        rows={{ videos, inProgress, queued: selectedTags.length ? [] : queued }}
        options={options} gridSize={gridSize} timeZone={timeZone}
        renderCard={(v, section) => {
          if (section === "continuing") return <VideoCard video={v} onPlay={video => onPlay(video, video.playback_context ?? inProgressQueue)} onChanged={handleInProgressChanged} />;
          if (section === "scheduled") return <VideoCard video={v} onPlay={video => onPlay(video, dueQueuedQueue)} onChanged={handleFeedCardChanged} />;
          return renderFeedCard(v);
        }}
        empty={loading || (selectedTags.length === 0 && subscriptionStateLoading) ? (
          <VideoGridSkeleton gridSize={gridSize} />
        ) : hasSubscriptions === false ? (
          <EmptyState
            art={<EmptyArt scene="noSubscriptions" />}
            title={t("feedEmptyNotFollowingTitle")}
            description={t("feedEmptyNotFollowingDescription")}
            action={<ButtonLink variant="primary" to="/subscriptions" leadingIcon={<Plus size={16} />}>{t("feedOnboardingAddChannels")}</ButtonLink>}
          />
        ) : selectedTags.length > 0 ? (
          <EmptyState
            icon={<Inbox />}
            title={t("feedEmptyNoTagMatchTitle")}
            description={t("feedEmptyNoTagMatchDescription")}
            action={<Button onClick={clearTags}>{t("feedEmptyNoTagMatchAction")}</Button>}
          />
        ) : (
          <EmptyState
            art={<EmptyArt scene="inboxZero" />}
            eyebrow={t("feedEmptyCaughtUpEyebrow")}
            title={t("feedEmptyCaughtUpTitle")}
            description={t("feedEmptyCaughtUpDescription")}
          />
        )}
      />
      {videos.length > 0 && loadingMore && <VideoGridSkeleton count={4} gridSize={gridSize} />}
      {videos.length > 0 && hasMore && !loadingMore && (
        <div className="load-more">
          <Button ref={loadMoreRef} onClick={() => setPage((p) => p + 1)}>{t("loadMore")}</Button>
        </div>
      )}

    </>
  );
}
