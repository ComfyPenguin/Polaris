import { describe, expect, it } from "vitest";
import {
  PAN_RAMP_FRACTION,
  PAN_RAMP_PROGRESS,
  STARFIELD_PAN_SPAN,
  computePanEnvelope,
} from "@/lib/observatory/pan-curve";

describe("Observatory interstellar whip-pan curve", () => {
  it("defines the 3-act trapezoidal ramp and sustained deep-space starfield span", () => {
    expect(PAN_RAMP_FRACTION).toBe(0.37);
    expect(STARFIELD_PAN_SPAN).toBe(10);

    const expectedRampProgress =
      ((2 / Math.PI) * PAN_RAMP_FRACTION) /
      (1 - 2 * PAN_RAMP_FRACTION + (4 / Math.PI) * PAN_RAMP_FRACTION);
    expect(PAN_RAMP_PROGRESS).toBeCloseTo(expectedRampProgress, 6);
    expect(computePanEnvelope(PAN_RAMP_FRACTION).panProgress).toBeCloseTo(expectedRampProgress, 6);
    expect(computePanEnvelope(0.05).panProgress).toBeGreaterThan(0.006);

    expect(computePanEnvelope(0)).toEqual({ panProgress: 0, panSpeed: 0 });
    expect(computePanEnvelope(-0.25)).toEqual({ panProgress: 0, panSpeed: 0 });
    expect(computePanEnvelope(1)).toEqual({ panProgress: 1, panSpeed: 0 });
    expect(computePanEnvelope(1.5)).toEqual({ panProgress: 1, panSpeed: 0 });

    const midpoint = computePanEnvelope(0.5);
    expect(midpoint.panProgress).toBeCloseTo(0.5, 6);
    expect(midpoint.panSpeed).toBe(1);
  });

  it("holds peak cruise speed across the middle plateau with C1 continuity and symmetry", () => {
    const samples = [0, 0.12, 0.24, 0.37, 0.44, 0.5, 0.56, 0.63, 0.76, 0.88, 1];
    let prevProgress = -1;
    for (const t of samples) {
      const env = computePanEnvelope(t);
      expect(env.panProgress).toBeGreaterThan(prevProgress);
      prevProgress = env.panProgress;
    }

    for (const cruiseT of [0.37, 0.44, 0.5, 0.56, 0.63]) {
      expect(computePanEnvelope(cruiseT).panSpeed).toBe(1);
    }

    for (const t of [0.08, 0.18, 0.26, 0.35]) {
      const a = computePanEnvelope(t);
      const b = computePanEnvelope(1 - t);
      expect(b.panProgress).toBeCloseTo(1 - a.panProgress, 6);
      expect(b.panSpeed).toBeCloseTo(a.panSpeed, 6);
    }

    for (const junction of [PAN_RAMP_FRACTION, 1 - PAN_RAMP_FRACTION]) {
      const before = computePanEnvelope(junction - 0.0001);
      const after = computePanEnvelope(junction + 0.0001);
      expect(Math.abs(after.panProgress - before.panProgress)).toBeLessThan(0.001);
      expect(Math.abs(after.panSpeed - before.panSpeed)).toBeLessThan(0.01);
    }
  });

  it("disables pan displacement and velocity when reduced motion is active", () => {
    for (const t of [0, 0.37, 0.5, 0.63, 1]) {
      expect(computePanEnvelope(t, true)).toEqual({ panProgress: 0, panSpeed: 0 });
    }
  });
});
