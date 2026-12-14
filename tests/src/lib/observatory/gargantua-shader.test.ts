import { describe, expect, it } from "vitest";
import { orbitalRate, createFlowField, fragment } from "@/lib/observatory/gargantua-shader";

describe("Gargantua disk rotation", () => {
  it("brings a feature on the inner disk around in 10 to 13 seconds", () => {
    const period = (2 * Math.PI) / orbitalRate(1.3);
    expect(period).toBeGreaterThan(10);
    expect(period).toBeLessThan(13);
  });
  it("keeps all bands orbiting together with slower outer material", () => {
    const inner = orbitalRate(1.3);
    const outer = orbitalRate(2.6);
    expect(outer).toBeGreaterThan(0);
    expect(inner / outer).toBeCloseTo(2 ** 1.5);
    expect(orbitalRate(1.8)).toBeGreaterThan(outer);
    expect(orbitalRate(1.8)).toBeLessThan(inner);
  });
});

describe("Gargantua flow field", () => {
  it("recreates the same turbulence after a GPU reset in a compact two-channel tile", () => {
    const field = createFlowField();
    expect(field.byteLength).toBe(256 * 256 * 2);
    const restored = createFlowField();
    expect(field.every((value, i) => value === restored[i])).toBe(true);
  });

  it("keeps local eddies smooth across the wrap and the fine grain independent", () => {
    const field = createFlowField();
    const difference = (offset: number, channel: number) => {
      let total = 0;
      for (let row = 0; row < 256; row++) {
        const start = row * 512 + channel;
        total += Math.abs(field[start]! - field[start + offset * 2]!);
      }
      return total / 256;
    };
    expect(difference(255, 1)).toBeLessThan(24);
    expect(difference(1, 1)).toBeLessThan(24);
    expect(difference(10, 1)).toBeGreaterThan(26);
    expect(difference(1, 0)).toBeGreaterThan(55);
  });
});

describe("Gargantua fragment alpha invariant", () => {
  it("clamps premultiplied RGB within the output alpha channel", () => {
    expect(fragment).toContain("vec3 rgb = max(mapped + grain, 0.);");
    expect(fragment).toContain("float alpha = max(coverage, max(rgb.r, max(rgb.g, rgb.b)));");
    expect(fragment).toContain("color = vec4(rgb, alpha) * uOpacity;");
  });
});
