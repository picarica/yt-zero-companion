export interface Position {
  position: number | null;
  duration: number | null;
  watched: boolean;
}

export interface Checkpoint extends Position {
  observedAt: number;
}

export interface Sample extends Position {
  position: number;
  duration: number;
  changedAt: number;
}

export function samePosition(a: Position, b: Position): boolean {
  return a.position === b.position && a.duration === b.duration && a.watched === b.watched;
}

// SQLite returns UTC with no zone and one-second precision. This is a visit, not a seek timestamp.
export function visitTime(value?: string): number | undefined {
  if (!value || !/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?$/.test(value)) return;
  const iso = value.replace(" ", "T");
  const time = Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(iso) ? iso : iso + "Z");
  return Number.isFinite(time) ? time : undefined;
}

// HTTP Date and SQLite both round to seconds. Don't infer ordering across a slow or skewed connection.
export function clocksMatch(date: string | null, sent: number, received: number): boolean {
  const time = Date.parse(date ?? "");
  return received >= sent && received - sent <= 2000 && time >= received - 2000 && time <= sent + 1000;
}

export function reconcile(base: Checkpoint, phone: Sample, server: Checkpoint, visit?: number): "phone" | "server" | "ask" {
  if (samePosition(phone, server)) return "server";
  if (samePosition(base, server)) return "phone";
  // A visit close to the last acknowledgment may be our own /watch, not a second viewer.
  if (!visit || visit <= base.observedAt + 2000 || visit > server.observedAt + 1000 ||
      phone.changedAt < base.observedAt || phone.changedAt > server.observedAt + 1000 ||
      (server.position === null && !server.watched) || Math.abs(visit - phone.changedAt) <= 2000) return "ask";
  return visit > phone.changedAt ? "server" : "phone";
}