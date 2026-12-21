import { expect, test } from "bun:test";
import { watchPhoneFrames } from "./videoFrames";

function player() {
  let frame: (() => void) | undefined;
  let time = 0;
  const seeks: number[] = [];
  const doc = Object.assign(new EventTarget(), { hidden: false, documentElement: { clientHeight: 640 } });
  const video = Object.assign(new EventTarget(), {
    ownerDocument: doc, isConnected: true, readyState: 4, videoWidth: 720,
    paused: false, seeking: false, ended: false, top: 0,
    requestVideoFrameCallback(callback: () => void) { frame = callback; return 0; },
    cancelVideoFrameCallback() { frame = undefined; },
    getBoundingClientRect() { return { width: 360, height: 200, top: this.top, bottom: this.top + 200 }; },
  });
  Object.defineProperty(video, "currentTime", { get: () => time, set: value => {
    seeks.push(value);
    video.dispatchEvent(new Event("seeking"));
  } });
  const stop = watchPhoneFrames(video as unknown as HTMLVideoElement)!;
  function tick(seconds: number, ms: number) {
    time = seconds;
    const original = Object.getOwnPropertyDescriptor(performance, "now");
    Object.defineProperty(performance, "now", { configurable: true, value: () => ms });
    try { video.dispatchEvent(new Event("timeupdate")); }
    finally {
      if (original) Object.defineProperty(performance, "now", original);
      else Reflect.deleteProperty(performance, "now");
    }
  }
  return { video, tick, stop, seeks, present: () => frame?.(), pending: () => !!frame };
}

test("an advancing phone clock without frames gets one in-place seek, not a replay loop", () => {
  const p = player();
  p.tick(10, 0);
  p.tick(13, 2800);
  expect(p.seeks).toEqual([]);
  p.tick(13.5, 3500);
  p.tick(14, 4000);
  p.tick(19, 9000);
  expect(p.seeks).toEqual([13.5]);
  p.present();
  p.tick(20, 10000);
  p.tick(24, 14000);
  expect(p.seeks).toEqual([13.5, 24]);
  p.stop();
});

test("healthy frames, a stopped clock, and offscreen, paused or buffering video don't seek", () => {
  const p = player();
  p.tick(1, 0);
  p.present();
  p.tick(5, 4000);
  p.tick(5, 9000);
  p.video.top = 700;
  p.tick(10, 14000);
  p.video.top = 0;
  for (const patch of [{ paused: true }, { seeking: true }, { ended: true }, { readyState: 1 }, { isConnected: false }]) {
    p.tick(12, 16000);
    Object.assign(p.video, patch);
    p.tick(16, 20000);
    expect(p.pending()).toBe(false);
    Object.assign(p.video, { paused: false, seeking: false, ended: false, readyState: 4, isConnected: true });
  }
  p.tick(17, 21000);
  p.video.ownerDocument.hidden = true;
  p.tick(21, 25000);
  expect(p.pending()).toBe(false);
  p.video.ownerDocument.hidden = false;
  p.tick(22, 26000);
  expect(p.pending()).toBe(true);
  p.stop();
  p.tick(30, 34000);
  expect(p.pending()).toBe(false);
  expect(p.seeks).toEqual([]);
});