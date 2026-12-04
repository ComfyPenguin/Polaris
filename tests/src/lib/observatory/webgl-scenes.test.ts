import { describe, expect, it } from "vitest";
import {
  PARTICLE_STRIDE_FLOATS,
  type WebglSceneKind,
  computeEarthIntroProgress,
  generateClusterData,
  generateEarthIntroData,
  generateGalaxyData,
  generateNebulaData,
  generatePlanetData,
  generateSceneData,
  generateStarfieldData,
  stepOrbitalCamera,
} from "@/lib/observatory/webgl-scenes";

function assertValidBuffer(data: Float32Array, allowEmpty = false) {
  expect(data.length % PARTICLE_STRIDE_FLOATS).toBe(0);
  if (!allowEmpty) {
    expect(data.length).toBeGreaterThan(0);
  }
  let nonFiniteCount = 0;
  for (let i = 0; i < data.length; i++) {
    if (!Number.isFinite(data[i])) nonFiniteCount++;
  }
  expect(nonFiniteCount).toBe(0);
}

describe("WebGL 3D procedural scenes", () => {
  it("generates deterministic finite starfield buffers and lowers count for mobile profile", () => {
    const highA = generateStarfieldData("high");
    const highB = generateStarfieldData("high");
    const mobile = generateStarfieldData("mobile");

    assertValidBuffer(highA);
    assertValidBuffer(mobile);
    expect(highA).toEqual(highB);
    expect(mobile.length).toBeLessThan(highA.length);
  });

  it("generates all five 3D scenes with non-empty core particles and reduced mobile budgets", () => {
    const scenes: WebglSceneKind[] = ["earth", "planetaria", "galaxias", "nebulosas", "cumulos"];

    for (const scene of scenes) {
      const high = generateSceneData(scene, "high");
      const mobile = generateSceneData(scene, "mobile");

      assertValidBuffer(high.glow, true);
      assertValidBuffer(high.dust, true);
      assertValidBuffer(high.core);
      expect(high.particleCount).toBeGreaterThan(1000);

      assertValidBuffer(mobile.glow, true);
      assertValidBuffer(mobile.dust, true);
      assertValidBuffer(mobile.core);
      expect(mobile.particleCount).toBeLessThan(high.particleCount);
    }
  });

  it("builds dedicated galaxy spiral, dust filaments, planetary rings, nebula pillars, and cluster core", () => {
    const earth = generateEarthIntroData("mobile");
    const planet = generatePlanetData("mobile");
    const galaxy = generateGalaxyData("mobile");
    const nebula = generateNebulaData("mobile");
    const cluster = generateClusterData("mobile");

    expect(earth.glow.length).toBeGreaterThan(0);
    expect(planet.core.length).toBeGreaterThan(0);
    expect(galaxy.glow.length).toBeGreaterThan(0);
    expect(galaxy.dust.length).toBeGreaterThan(0);
    expect(nebula.dust.length).toBeGreaterThan(0);
    expect(cluster.core.length).toBeGreaterThan(0);
  });

  it("damps orbital camera smoothly without overshooting or NaN", () => {
    const start = { yaw: 0, pitch: 0.2, dist: 12, panY: 0 };
    const target = { yaw: Math.PI / 2, pitch: 0.6, dist: 9, panY: 1.5 };

    const stepped = stepOrbitalCamera(start, target, 0.016);
    expect(stepped.yaw).toBeGreaterThan(start.yaw);
    expect(stepped.yaw).toBeLessThan(target.yaw);
    expect(stepped.dist).toBeLessThan(start.dist);
    expect(stepped.dist).toBeGreaterThan(target.dist);

    const idle = stepOrbitalCamera(target, target, 0.016);
    expect(idle).toEqual(target);
  });

  it("clamps and eases Earth orbital pull-back progress cleanly between 0 and 1", () => {
    expect(computeEarthIntroProgress(-0.5, 2.6)).toBe(0);
    expect(computeEarthIntroProgress(0, 2.6)).toBe(0);
    const mid = computeEarthIntroProgress(1.3, 2.6);
    expect(mid).toBeGreaterThan(0.3);
    expect(mid).toBeLessThan(0.95);
    expect(computeEarthIntroProgress(2.6, 2.6)).toBe(1);
    expect(computeEarthIntroProgress(10, 2.6)).toBe(1);
    expect(computeEarthIntroProgress(0.5, 0)).toBe(1);
  });
});
