import { expect, test } from "bun:test";
import { clocksMatch, reconcile, visitTime } from "./reconcile";

const base = { position: 15, duration: 100, watched: false, observedAt: 1000 };
const server = { ...base, position: 50, observedAt: 14000 };
const phone = { position: 3, duration: 100, watched: false, changedAt: 8000 };

test("SQLite history is UTC; unparseable timestamps are not evidence", () => {
  expect(visitTime("2026-03-01 10:00:00")).toBe(Date.UTC(2026, 2, 1, 10));
  expect(visitTime("2026-03-01T11:00:00+01:00")).toBe(Date.UTC(2026, 2, 1, 10));
  expect(visitTime("yesterday")).toBe(undefined);
});

test("unchanged server accepts a rewind; already-applied writes do not replay", () => {
  expect(reconcile(base, phone, { ...base, observedAt: 9000 })).toBe("phone");
  expect(reconcile(base, phone, { ...server, position: 3 })).toBe("server");
});

test("use the newer event, not the higher position", () => {
  expect(reconcile(base, phone, server, 4000)).toBe("phone");
  expect(reconcile(base, phone, { ...server, position: 1 }, 12000)).toBe("server");
});

test("the phone's previous visit is not a timestamp for a new server seek", () => {
  const last = { ...base, position: 21, observedAt: 1500 };
  expect(reconcile(last, { ...phone, position: 39 }, { ...server, position: 8 }, 2000)).toBe("ask");
});

test("require a fresh server clock before using visit timestamps", () => {
  const date = new Date(5000).toUTCString();
  expect(clocksMatch(date, 4450, 4600)).toBe(true);
  expect(clocksMatch(date, 5900, 6000)).toBe(true);
  expect(clocksMatch(null, 4450, 4600)).toBe(false);
  expect(clocksMatch(date, 9000, 9200)).toBe(false);
  expect(clocksMatch(date, 3000, 3300)).toBe(false);
  expect(clocksMatch(date, 4500, 6700)).toBe(false);
});

test("missing, stale, tied, future, reset and skewed evidence need a decision", () => {
  for (const visit of [undefined, 500, 6000, 6700, 8000, 9200, 20000]) expect(reconcile(base, phone, server, visit)).toBe("ask");
  expect(reconcile(base, phone, { ...server, position: null }, 12000)).toBe("ask");
  expect(reconcile(base, { ...phone, changedAt: 30000 }, server, 8000)).toBe("ask");
  expect(reconcile(base, phone, { ...base, watched: true })).toBe("ask");
});