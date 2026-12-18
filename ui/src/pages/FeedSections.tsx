import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Clock } from "lucide-react";
import type { Channel, Video } from "../api";
import { Button, Divider, RevealRegion } from "../components/ui";
import { subscribe } from "../events";
import type { GridSize } from "../gridSize";
import { useI18n } from "../i18n";
import { img } from "../img";
import { feedLayout, type FeedOptions, type FeedRows } from "./feedLayout";
import "./FeedPage.css";

const FEED_WEEKDAY_KEYS = [
  "feedDayWeekday0", "feedDayWeekday1", "feedDayWeekday2", "feedDayWeekday3",
  "feedDayWeekday4", "feedDayWeekday5", "feedDayWeekday6",
] as const;
const FEED_DAY_KEYS = { today: "feedDayToday", yesterday: "feedDayYesterday", beforeYesterday: "feedDayBeforeYesterday", earlier: "feedDayEarlier" } as const;

function useHScroll() {
  const [shadowLeft, setShadowLeft] = useState(false);
  const [shadowRight, setShadowRight] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  const ref = useCallback((el: HTMLDivElement | null) => {
    cleanupRef.current?.();
    cleanupRef.current = null;
    if (!el) return;
    const update = () => {
      setShadowLeft(el.scrollLeft > 4);
      setShadowRight(el.scrollLeft < el.scrollWidth - el.clientWidth - 4);
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const mo = new MutationObserver(update);
    mo.observe(el, { childList: true, subtree: false });
    cleanupRef.current = () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);

  return { ref, className: `h-scroll-wrap${shadowLeft ? " shadow-left" : ""}${shadowRight ? " shadow-right" : ""}` };
}

export type AvatarChannel = Pick<Channel, "channel_id" | "title" | "thumbnail" | "subscriber_count"> & { is_live?: number };

export function FeedChannels({ channels }: { channels: AvatarChannel[] }) {
  const { t } = useI18n();
  const scroll = useHScroll();
  if (!channels.length) return null;
  return (
    <div className={`${scroll.className} channel-avatar-section`}>
      <div className="channel-avatar-row" ref={scroll.ref}>
        {channels.map((ch) => (
          <Link key={ch.channel_id} to={`/channel/${encodeURIComponent(ch.channel_id)}`} className="channel-avatar-item">
            <div className="channel-avatar-wrap">
              {ch.thumbnail ? (
                <img className="channel-avatar-img" src={img(ch.thumbnail)} alt="" />
              ) : (
                <div className="channel-avatar-img channel-avatar-placeholder" />
              )}
              {ch.is_live === 1 && <span className="channel-avatar-live">{t("liveBadge")}</span>}
            </div>
            <span className="channel-avatar-name">{ch.title}</span>
            {ch.subscriber_count && <span className="channel-avatar-subs">{ch.subscriber_count}</span>}
          </Link>
        ))}
      </div>
    </div>
  );
}

type Shelf = "continuing" | "scheduled";
type RenderCard<T> = (video: T, section: Shelf | "grid") => ReactNode;

function FeedShelf<T extends Video>({ section, videos, gridSize, width, renderCard }: {
  section: Shelf; videos: T[]; gridSize: GridSize; width: number; renderCard: RenderCard<T>;
}) {
  const { t } = useI18n();
  const scroll = useHScroll();
  const [expanded, setExpanded] = useState(false);
  const continuing = section === "continuing";
  const id = continuing ? "continue-watching-list" : "scheduled-feed-list";
  const toggle = videos.length > 3 && (
    <Button size="sm" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(value => !value)}>
      {t(expanded ? "showLess" : "showMore")}
    </Button>
  );
  return <RevealRegion open={videos.length > 0}>
    <div className={continuing ? "continue-watching-section" : "time-section"}>
      <div className="time-section-header">
        <Clock size={16} />
        <span>{t(continuing ? "continueWatching" : "navWatchlist")}</span>
        {continuing && <><span>({videos.length})</span>{toggle}</>}
      </div>
      {continuing ? (
        <div id={id} className={`video-grid video-grid--${gridSize}`}>
          {(expanded ? videos : videos.slice(0, 3)).map(v => <Fragment key={v.video_id}>{renderCard(v, section)}</Fragment>)}
        </div>
      ) : <>
        <div className={scroll.className}>
          <div id={id} className={`h-scroll-row h-scroll-row--${gridSize} mobile-preview-row${expanded ? " is-expanded" : ""}`} ref={scroll.ref}>
            {videos.map(v => <div key={v.video_id} className="h-scroll-card" style={{ width }}>{renderCard(v, section)}</div>)}
          </div>
        </div>
        {toggle && <div className="mobile-preview-toggle">{toggle}</div>}
      </>}
    </div>
  </RevealRegion>;
}

export function FeedSections<T extends Video>({ rows, options, gridSize, renderCard, timeZone, empty }: {
  rows: FeedRows<T>; options: FeedOptions; gridSize: GridSize; renderCard: RenderCard<T>; timeZone: string; empty?: ReactNode;
}) {
  const { t } = useI18n();
  const { continuing, scheduled, grid, days } = feedLayout(rows, options, new Date(), timeZone);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(220);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const update = () => {
      const min = Number.parseInt(getComputedStyle(el).getPropertyValue("--video-card-min"), 10) || 248;
      const w = el.clientWidth;
      const gap = 12;
      // Match the grid's auto-fill calculation, including the space between cards.
      const cols = Math.max(1, Math.floor((w + gap) / (min + gap)));
      setWidth(Math.min(w, Math.max(min, Math.floor((w - (cols - 1) * gap) / cols))));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    const changed = subscribe("video-card-size-changed", update);
    const applied = subscribe("video-card-size-applied", update);
    return () => { ro.disconnect(); changed(); applied(); };
  }, []);

  const renderGrid = (items: T[]) => <div className={`video-grid video-grid--${gridSize}`}>
    {items.map(v => <Fragment key={v.video_id}>{renderCard(v, "grid")}</Fragment>)}
  </div>;
  return <>
    <div ref={wrap}>
      <FeedShelf section="continuing" videos={continuing} gridSize={gridSize} width={width} renderCard={renderCard} />
      <FeedShelf section="scheduled" videos={scheduled} gridSize={gridSize} width={width} renderCard={renderCard} />
    </div>
    <RevealRegion open={(continuing.length > 0 || scheduled.length > 0) && !days?.length}><Divider /></RevealRegion>
    {!rows.videos.length ? empty : days ? days.map(group => (
      <Fragment key={group.key}>
        <Divider label={t(group.label.kind === "weekday" ? FEED_WEEKDAY_KEYS[group.label.weekday] : FEED_DAY_KEYS[group.label.kind])} />
        {renderGrid(group.items)}
      </Fragment>
    )) : renderGrid(grid)}
  </>;
}