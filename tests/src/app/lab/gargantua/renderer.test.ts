import { describe, expect, it } from "vitest";
import { renderSize, adaptQuality, nextFrameTime } from "@/app/lab/gargantua/renderer";

describe("Gargantua rendering budget", () => {
  it("preserves aspect ratio and limits dense displays", () => {
    for (const [w, h] of [
      [3840, 2160],
      [390, 844],
    ] as const) {
      const [width, height] = renderSize(w, h, 3, 1);
      expect(width * height).toBeLessThanOrEqual(2100000);
      expect(width / height).toBeCloseTo(w / h, 2);
      expect(width).toBeLessThanOrEqual(w * 2);
    }
  });
  it("reduces resolution on slow frames, avoids oscillation and recovers", () => {
    expect(adaptQuality(1, 100)).toBeCloseTo(0.58, 1);
    expect(adaptQuality(1, 55)).toBeLessThan(1);
    expect(adaptQuality(0.8, 33)).toBe(0.8);
    expect(adaptQuality(0.8, 17)).toBeGreaterThan(0.8);
    expect(adaptQuality(0.5, 100)).toBe(0.5);
    expect(adaptQuality(1, 12)).toBe(1);
  });
});

it("limits rendering to 30 frames per second on high-refresh screens", () => {
  for (const hz of [60, 90, 120, 144]) {
    let next = 0;
    let frames = 0;
    for (let i = 0; i < hz; i++) {
      const now = (i * 1000) / hz;
      if (now >= next) {
        frames++;
        next = nextFrameTime(now, next);
      }
    }
    expect(frames).toBe(30);
  }
  expect(nextFrameTime(2000, 50)).toBeGreaterThan(2000);
});
