import { useState } from "react";
import { Check, HardDriveDownload, LoaderCircle, AlertCircle } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { api, type DownloadItem, type Video } from "../api";
import { Button, Dialog } from "../components/ui";
import { isIncognitoMode } from "../incognitoMode";
import { currentOwner, enqueue, useEntry, useMirror } from "./library";

export function SaveButton({ video, compact = false, menu = false }: { video: Video | DownloadItem; compact?: boolean; menu?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const item = useEntry(video.video_id);
  const transfer = useMirror().transfers[video.video_id];
  const navigate = useNavigate();
  const owner = currentOwner();
  if (!owner || isIncognitoMode() || !/^[\w-]+$/.test(video.video_id)) return null;
  if ("user_id" in video) {
    if (video.user_id !== owner.id || video.status !== "done") return null;
  } else if (video.is_private || video.downloads_allowed === false || video.live_status === "live" || video.live_status === "upcoming") return null;
  const Icon = item?.bytes ? Check : item?.error ? AlertCircle : (transfer && transfer !== "failed") || item ? LoaderCircle : HardDriveDownload;
  const label = item?.bytes ? "Saved on phone" : item?.error ? "Check download" : transfer === "failed" ? "Retry save" : transfer || (item ? "Waiting to save" : "Save to phone");
  return <>
    <button type="button" className={menu ? "more-item-always" : compact ? "action-btn" : "ui-button ui-button--default ui-button--md device-save"} title={label} aria-label={label}
      onClick={e => {
        e.preventDefault(); e.stopPropagation();
        if (item || Icon === LoaderCircle) navigate("/downloads?filter=phone");
        else { setError(false); setConfirm(true); }
      }}>
      <Icon className={Icon === LoaderCircle ? "spin" : undefined} />{!compact && <span>{label}</span>}
    </button>
    <Dialog open={confirm} onOpenChange={setConfirm} title="Save to phone?" closeLabel="Cancel" busy={busy} dismissible={!busy}
      footer={<><Button disabled={busy} onClick={e => { e.stopPropagation(); setConfirm(false); }}>Cancel</Button>
        <Button variant="primary" disabled={busy} onClick={async e => {
          e.stopPropagation();
          setBusy(true);
          try {
            const full = "user_id" in video ? (await api.video(video.video_id)).video : video;
            if (currentOwner()?.uuid !== owner.uuid) return;
            enqueue(full);
            setConfirm(false);
          } catch { setError(true); }
          finally { setBusy(false); }
        }}>Save</Button></>}>
      <strong>{video.title}</strong>
      <p>{"user_id" in video || video.download_status === "done" ? "Copy the server file to your phone for offline playback." : "YT Zero will prepare a server copy first. The phone will then copy it when your sync conditions are met."}</p>
      {error && <p role="alert">Could not save this video. Check your connection and available space.</p>}
    </Dialog>
  </>;
}