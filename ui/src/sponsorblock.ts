import type { SponsorSegment } from "./api";

export function activeSponsorSkip(segments: SponsorSegment[], position: number, disabled: Set<string>) {
  return segments.find(({ UUID, segment: [start, end] }) =>
    !disabled.has(UUID) && position >= start && position < end - 0.3);
}

// Match yt-dlp's duration tolerance; the phone copy can predate an edit on YouTube.
export function savedSponsorSegments(id: string, rows: SponsorSegment[], duration: number) {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  return normalizeSponsorSegments(id, rows).filter(({ videoDuration, segment: [start, end] }) => {
    const diff = videoDuration ? Math.abs(duration - videoDuration) : 0;
    return start < duration && end <= duration + 1 && (diff < 1 || (diff < 5 && diff < (end - start) * 0.05));
  }).map(row => ({ ...row, segment: [row.segment[0], Math.min(row.segment[1], duration)] as [number, number] }));
}

export function normalizeSponsorSegments(videoId: string, segments: SponsorSegment[]): SponsorSegment[] {
  return segments.flatMap((segment, index) => {
    if (segment?.actionType !== "skip" || !Array.isArray(segment.segment) || typeof segment.category !== "string") return [];
    const [start, end] = segment.segment;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) return [];
    const apiUuid = segment.UUID || (segment as SponsorSegment & { uuid?: string }).uuid;
    return [{
      ...segment,
      segment: [start, end] as [number, number],
      UUID: apiUuid || `${videoId}:${segment.category}:${start}:${end}:${index}`,
    }];
  });
}
