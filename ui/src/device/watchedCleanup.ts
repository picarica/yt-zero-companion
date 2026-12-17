import type { DownloadConfigResponse, DownloadsResponse, RemovedDownload, Video } from "../api";
import { http } from "../apiHttp";
import type { Entry } from "./library";
import { watchedCleanupHours, type Preferences } from "./preferences";
import { visitTime } from "./reconcile";

export type Candidate = { entry: Entry; video: Video };

export function canClean(entry: Entry, video: Video, watching?: string) {
  return (entry.bytes ?? 0) > 0 && !entry.pending && !entry.conflict && !entry.syncError && !entry.error &&
    entry.id === video.video_id && entry.id !== watching && video.watched === 1 &&
    video.download_pinned === 0 && video.download_playlist_protected === 0;
}

export async function expiredCopies(candidates: Candidate[], user: number, prefs: Preferences, now: number) {
  if (!prefs.useServerCleanup && !prefs.cleanupHours) return [];
  const { settings } = await http<DownloadConfigResponse>("/downloads/config", { cache: "no-store" });
  const hours = watchedCleanupHours(settings, prefs);
  if (!hours) return [];
  const cutoff = now - hours * 3_600_000;
  // Only the downloads list includes protection from followed playlists.
  const { scope, downloads } = await http<DownloadsResponse>("/downloads", { cache: "no-store" });
  if (scope !== "mine" || downloads.some(row => row.user_id !== user)) return [];
  const rows = new Map(downloads.map(row => [row.video_id, row]));
  const expired: Candidate[] = [];
  const history = new Map<string, Candidate>();
  const missingFinish = new Map<string, Candidate>();
  for (const candidate of candidates) {
    const { entry, video } = candidate;
    if (!canClean(entry, video) || (settings.keep_liked === 1 && video.liked !== 0 && video.liked !== null)) continue;
    const row = rows.get(entry.id);
    if (video.download_status !== (row ? "done" : null)) continue;
    if (row && (row.status !== "done" || row.pinned !== 0 || row.playlist_protected !== 0)) continue;
    if (video.in_history === 1) history.set(entry.id, candidate);
    else if (video.in_history === 0) {
      // Bulk marks have no history row. Never substitute this date for an unreadable history entry.
      const finished = visitTime((row ? row.finished_at : entry.finishedAt) ?? undefined);
      if (finished !== undefined && finished <= cutoff) expired.push(candidate);
      else if (!row && entry.finishedAt == null) missingFinish.set(entry.id, candidate);
    }
  }
  // Older phone copies predate finishedAt. A removed row can supply the missing date, not watched status.
  if (missingFinish.size) {
    const removed = await http<{ items: RemovedDownload[] }>("/downloads/removed", { cache: "no-store" }).catch(() => undefined);
    for (const row of removed?.items ?? []) {
      const candidate = missingFinish.get(row.video_id);
      const finished = visitTime(row.finished_at ?? undefined);
      if (candidate && finished !== undefined && finished <= cutoff) expired.push(candidate);
    }
  }
  // The server returns one latest visit per video, newest first. Share pages across all copies.
  for (let page = 0; history.size; page++) {
    const result = await http<{ videos: Video[]; page: number; has_more: boolean }>(`/history?page=${page}`, { cache: "no-store" });
    if (result.page !== page) break;
    for (const visit of result.videos) {
      const candidate = history.get(visit.video_id);
      if (!candidate) continue;
      history.delete(visit.video_id);
      const time = visitTime(visit.watched_at);
      if (visit.watched === 1 && time !== undefined && time <= cutoff) expired.push(candidate);
    }
    if (!result.has_more || !result.videos.length) break;
  }
  return expired;
}