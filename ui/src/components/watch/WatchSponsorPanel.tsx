import type { CSSProperties, Dispatch, SetStateAction } from "react";
import { Pause, Play } from "lucide-react";
import { SB_CATEGORIES, type SponsorSegment } from "../../api";
import { useI18n } from "../../i18n";
import { formatWatchTime } from "../../pages/watchRuntime";
import { Button, Switch } from "../ui";
import { WatchPanel } from "../WatchPanel";

export default function WatchSponsorPanel({ segments, paused, setPaused, disabled, setDisabled, locked, onSeek }: {
  segments: SponsorSegment[];
  paused: boolean;
  setPaused: Dispatch<SetStateAction<boolean>>;
  disabled: Set<string>;
  setDisabled: Dispatch<SetStateAction<Set<string>>>;
  locked?: boolean;
  onSeek: (seconds: number) => void;
}) {
  const { t } = useI18n();
  if (!segments.length) return null;
  const label = t(paused ? "sbResume" : "sbPause");
  return <WatchPanel title={t("sbSegmentsTitle").replace(/:$/, "")} ariaLabel={t("sbSegmentsTitle")}
    className={`sb-segments--sponsor${paused ? " sb-paused" : ""}`}
    action={<Button size="sm" variant={paused ? "secondary" : "ghost"} className="sb-pause-btn"
      leadingIcon={paused ? <Play /> : <Pause />} onClick={() => setPaused(p => !p)} title={label}>{label}</Button>}>
    {[...segments].sort((a, b) => a.segment[0] - b.segment[0]).map(seg => {
      const cat = SB_CATEGORIES.find(c => c.id === seg.category);
      const off = disabled.has(seg.UUID);
      return <div key={seg.UUID} className={`sb-segment-row${off ? " disabled" : ""}`}
        style={{ "--sb-color": cat?.color ?? "#888" } as CSSProperties}>
        <button type="button" className="sb-segment-seek" disabled={locked} onClick={() => onSeek(seg.segment[0])}>
          <span className="sb-dot" aria-hidden="true" />
          <span className="sb-segment-name">{cat ? t(cat.labelKey) : seg.category}</span>
          <span className="sb-time">{formatWatchTime(seg.segment[0])} → {formatWatchTime(seg.segment[1])}</span>
        </button>
        <span className="sb-seg-toggle">
          <Switch checked={!paused && !off} disabled={paused} ariaLabel={off ? t("sbSegEnable") : t("sbSegDisable")}
            onCheckedChange={() => setDisabled(prev => {
              const next = new Set(prev);
              if (next.has(seg.UUID)) next.delete(seg.UUID);
              else next.add(seg.UUID);
              return next;
            })} />
        </span>
      </div>;
    })}
  </WatchPanel>;
}