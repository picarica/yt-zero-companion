import { describe, expect, test } from "bun:test";
import {
  isMatchingLocalPlayerDoubleTap,
  localPlayerTapSide,
  nextTouchTap,
  resolveLocalPlayerDoubleActivation,
} from "./localPlayerTapGesture";

describe("local player tap gestures", () => {
  test("maps the left and right halves of the video to seek directions", () => {
    expect(localPlayerTapSide(199, 100, 200)).toBe("back");
    expect(localPlayerTapSide(200, 100, 200)).toBe("forward");
  });

  test("recognizes two nearby taps on the same side", () => {
    expect(isMatchingLocalPlayerDoubleTap(
      { side: "back", timestamp: 1_000 },
      { side: "back", timestamp: 1_300 },
    )).toBe(true);
    expect(isMatchingLocalPlayerDoubleTap(
      { side: "back", timestamp: 1_000 },
      { side: "forward", timestamp: 1_300 },
    )).toBe(false);
    expect(isMatchingLocalPlayerDoubleTap(
      { side: "back", timestamp: 1_000 },
      { side: "back", timestamp: 1_500 },
    )).toBe(false);
  });

  test("seeks for touch double taps without exiting fullscreen", () => {
    expect(resolveLocalPlayerDoubleActivation("touch", 120, 100, 200)).toBe("back");
    expect(resolveLocalPlayerDoubleActivation("touch", 280, 100, 200)).toBe("forward");
    expect(resolveLocalPlayerDoubleActivation("mouse", 120, 100, 200)).toBe("fullscreen");
  });

  test("each additional tap seeks again; changing sides or waiting starts a fresh gesture", () => {
    const first = nextTouchTap(null, { side: "forward", timestamp: 100 });
    const second = nextTouchTap(first, { side: "forward", timestamp: 340 });
    const third = nextTouchTap(second, { side: "forward", timestamp: 520 });
    expect([first.seconds, second.seconds, third.seconds]).toEqual([undefined, 10, 20]);
    expect(nextTouchTap(third, { side: "back", timestamp: 650 }).seconds).toBe(undefined);
    expect(nextTouchTap(third, { side: "forward", timestamp: 900 }).seconds).toBe(undefined);
  });
});
