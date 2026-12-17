import { Gauge } from "lucide-react";
import { useI18n } from "../../i18n";
import { Button, FloatingPopover, Menu, MenuItem } from "../ui";

export default function WatchSpeedMenu({ speed, speeds, open, onOpenChange, onChange, reset, locked, rootClassName }: {
  speed: string; speeds: string[]; open: boolean; onOpenChange: (open: boolean) => void;
  onChange: (speed: string | null) => void; reset: boolean; locked?: string; rootClassName?: string;
}) {
  const { t } = useI18n();
  return <FloatingPopover triggerClassName={rootClassName} align="end" open={open}
    onOpenChange={next => { if (!locked) onOpenChange(next); }} className="watch-speed-popover"
    trigger={<Button disabled={!!locked} variant={speed !== "1" ? "secondary" : "default"} title={locked || t("playbackSpeed")}>
      <Gauge size={15} /> {speed}×
    </Button>}>
    <Menu className="watch-speed-menu">
      {speeds.map(s => <MenuItem key={s} selected={speed === s} onClick={() => onChange(s)}>{s}×</MenuItem>)}
      {reset && <MenuItem onClick={() => onChange(null)}>{t("speedDefault")}</MenuItem>}
    </Menu>
  </FloatingPopover>;
}