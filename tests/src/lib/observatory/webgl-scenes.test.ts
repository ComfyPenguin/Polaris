import { describe, expect, it } from "vitest";
import {
  PARTICLE_STRIDE_FLOATS,
  SCENE_MODEL_PATHS,
  WARP_STRIDE_FLOATS,
  type WebglSceneKind,
  computeEarthIntroProgress,
  computeIntroJourneyState,
  computeNormalizedModelScale,
  computeResponsiveStageLayout,
  computeScrollJourneyState,
  computeSunLightDirection,
  generateClusterData,
  generateEarthIntroData,
  generateGalaxyData,
  generateNebulaData,
  generatePlanetData,
  generateSceneData,
  generateStarfieldData,
  generateWarpStreaksData,
  getEffectiveAnisotropy,
  getModelUrlForScene,
  getSceneSpinDirection,
  shouldStartLoadingScene,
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

  it("generates deterministic finite interstellar warp streak pairs for high and mobile profiles", () => {
    const highA = generateWarpStreaksData("high");
    const highB = generateWarpStreaksData("high");
    const mobile = generateWarpStreaksData("mobile");

    expect(highA.length).toBeGreaterThan(0);
    expect(highA.length % (WARP_STRIDE_FLOATS * 2)).toBe(0);
    expect(highA).toEqual(highB);

    expect(mobile.length).toBeGreaterThan(0);
    expect(mobile.length % (WARP_STRIDE_FLOATS * 2)).toBe(0);
    expect(mobile.length).toBeLessThan(highA.length);

    let nonFiniteCount = 0;
    for (let i = 0; i < highA.length; i++) {
      if (!Number.isFinite(highA[i])) nonFiniteCount++;
    }
    expect(nonFiniteCount).toBe(0);

    let minRadius = Infinity;
    let maxBrightness = 0;
    for (let i = 0; i < highA.length; i += WARP_STRIDE_FLOATS) {
      const r = Math.hypot(highA[i]!, highA[i + 1]!);
      if (r < minRadius) minRadius = r;
      const brightness = highA[i + 8]!;
      if (brightness > maxBrightness) maxBrightness = brightness;
    }
    expect(minRadius).toBeGreaterThanOrEqual(4.0);
    expect(maxBrightness).toBeLessThanOrEqual(0.6);
  });

  it("transitions smoothly from Earth pull-back through interstellar warp onto Saturn (Planetario)", () => {
    const start = computeIntroJourneyState(0);
    expect(start.earthAlpha).toBe(1);
    expect(start.earthZOffset).toBe(0);
    expect(start.warpIntensity).toBe(0);
    expect(start.saturnAlpha).toBe(0);

    const midWarp = computeIntroJourneyState(0.52);
    expect(midWarp.warpIntensity).toBeGreaterThan(0.65);
    expect(midWarp.earthZOffset).toBeLessThan(-15);
    expect(midWarp.fovRad).toBeGreaterThan(0.82);
    expect(midWarp.fovRad).toBeLessThan(0.98);
    expect(midWarp.warpTravel).toBeGreaterThan(0);

    const end = computeIntroJourneyState(1);
    expect(end.earthAlpha).toBe(0);
    expect(end.warpIntensity).toBe(0);
    expect(end.saturnAlpha).toBe(1);
    expect(end.saturnZOffset).toBe(0);
    expect(end.fovRad).toBeCloseTo(0.768, 3);

    const reducedMid = computeIntroJourneyState(0.52, true);
    expect(reducedMid.warpIntensity).toBe(0);
    expect(reducedMid.earthZOffset).toBe(0);
    expect(reducedMid.saturnZOffset).toBe(0);
    expect(reducedMid.fovRad).toBeCloseTo(0.768, 5);
    expect(reducedMid.earthAlpha + reducedMid.saturnAlpha).toBeGreaterThan(0.9);
  });

  it("rotates the spiral galaxy in reverse so its spiral arms trail naturally", () => {
    expect(getSceneSpinDirection("galaxias")).toBe(-1);
    expect(getSceneSpinDirection("planetaria")).toBe(1);
    expect(getSceneSpinDirection("earth")).toBe(1);
    expect(getSceneSpinDirection("black-hole")).toBe(1);
    expect(getSceneSpinDirection("sun")).toBe(1);
  });

  it("maps WebGL scenes to optimized GLB asset URLs and computes safe normalization scales", () => {
    expect(SCENE_MODEL_PATHS.earth).toBe("/models/earth.glb");
    expect(SCENE_MODEL_PATHS.planetaria).toBe("/models/saturn.glb");
    expect(SCENE_MODEL_PATHS.galaxias).toBe("/models/galaxy.glb");
    expect(SCENE_MODEL_PATHS["black-hole"]).toBe("/models/black-hole.glb");
    expect(SCENE_MODEL_PATHS.sun).toBe("/models/sun.glb");

    expect(getModelUrlForScene("earth")).toBe("/models/earth.glb");
    expect(getModelUrlForScene("planetaria")).toBe("/models/saturn.glb");
    expect(getModelUrlForScene("galaxias")).toBe("/models/galaxy.glb");
    expect(getModelUrlForScene("black-hole")).toBe("/models/black-hole.glb");
    expect(getModelUrlForScene("sun")).toBe("/models/sun.glb");
    expect(getModelUrlForScene("nebulosas")).toBeNull();
    expect(getModelUrlForScene("cumulos")).toBeNull();

    expect(computeNormalizedModelScale(20, 5)).toBeCloseTo(0.5, 6);
    expect(computeNormalizedModelScale(0, 5)).toBe(1);
    expect(computeNormalizedModelScale(-3, 5)).toBe(1);
    expect(computeNormalizedModelScale(10, 0)).toBe(1);
    expect(computeNormalizedModelScale(Number.NaN, 5)).toBe(1);
  });

  it("frames the opening Earth below a rising horizon, with the Sun in the upper-left sky", () => {
    for (const aspect of [390 / 844, 1.28, 16 / 9, 2.04]) {
      const layout = computeResponsiveStageLayout(aspect);
      const halfHeight = Math.tan(0.768 / 2);
      const depth = layout.earthStartDist;
      const radius = 3.2 * layout.earthScale;
      const [x, y] = layout.earthPos;
      // Intersect a camera ray with Earth's sphere to sample the visible face.
      function nearSurfaceDepth(dx: number, dy: number) {
        const rayLengthSq = dx * dx + dy * dy + 1;
        const projection = x * dx + y * dy + depth;
        const disc =
          projection ** 2 - rayLengthSq * (x * x + y * y + depth * depth - radius * radius);
        return disc < 0 ? null : (projection - Math.sqrt(disc)) / rayLengthSq;
      }
      const light = computeSunLightDirection(layout.sunPos, layout.earthPos, 1);
      let surfaceSamples = 0;
      let nightSamples = 0;
      for (let row = 0; row < 20; row++) {
        for (let col = 0; col < 32; col++) {
          const dx = ((2 * (col + 0.5)) / 32 - 1) * halfHeight * aspect;
          const dy = (1 - (2 * (row + 0.5)) / 20) * halfHeight;
          const z = nearSurfaceDepth(dx, dy);
          if (z === null) continue;
          surfaceSamples++;
          if ((dx * z - x) * light[0] + (dy * z - y) * light[1] + (depth - z) * light[2] < 0)
            nightSamples++;
        }
      }
      expect(nightSamples / surfaceSamples).toBeGreaterThan(0.3);
      expect(nightSamples / surfaceSamples).toBeLessThan(0.65);
      expect(depth / radius).toBeGreaterThan(1.5);
      expect(nearSurfaceDepth(-0.8 * halfHeight * aspect, 0.4 * halfHeight)).toBeNull();
      expect(nearSurfaceDepth(0, -0.9 * halfHeight)).not.toBeNull();
      expect(nearSurfaceDepth(0.7 * halfHeight * aspect, -0.2 * halfHeight)).not.toBeNull();
    }
  });

  it("computes off-center responsive stage layouts keeping Saturn rings unclipped and Sun in upper-left", () => {
    const fovRad = 0.768;
    const tanHalfFov = Math.tan(fovRad / 2);

    for (const aspect of [1280 / 720, 390 / 844]) {
      const layout = computeResponsiveStageLayout(aspect);

      // Every celestial body is framed off-center horizontally
      expect(Math.abs(layout.earthPos[0])).toBeGreaterThan(0.5);
      expect(Math.abs(layout.saturnPos[0])).toBeGreaterThan(0.4);
      expect(Math.abs(layout.blackHolePos[0])).toBeGreaterThan(0.4);
      expect(layout.saturnPos[0]).toBeGreaterThan(0);
      expect(layout.blackHolePos[0]).toBeLessThan(0);

      // Saturn's outer rings fit cleanly within horizontal frustum bounds with margin
      const saturnRingHalfWidth = 4.55 * layout.saturnScale;
      const saturnFrustumHalfWidth = layout.saturnDist * tanHalfFov * aspect;
      expect(layout.saturnPos[0] + saturnRingHalfWidth).toBeLessThan(saturnFrustumHalfWidth);
      expect(Math.abs(layout.saturnPos[0] - saturnRingHalfWidth)).toBeLessThan(
        saturnFrustumHalfWidth,
      );

      // Distant Sun projects cleanly into upper-left sky on both desktop and mobile
      const depthFromSaturn = layout.saturnDist - layout.sunPos[2];
      const sunHalfH = depthFromSaturn * tanHalfFov;
      const sunHalfW = sunHalfH * aspect;
      const sunNdcX = layout.sunPos[0] / sunHalfW;
      const sunNdcY = layout.sunPos[1] / sunHalfH;
      expect(sunNdcX).toBeGreaterThan(-0.92);
      expect(sunNdcX).toBeLessThan(-0.35);
      expect(sunNdcY).toBeGreaterThan(0.42);
      expect(sunNdcY).toBeLessThan(0.86);
    }
  });

  it("computes continuous reversible scroll journey between Saturn and Black Hole", () => {
    const start = computeScrollJourneyState(0);
    expect(start.saturnAlpha).toBe(1);
    expect(start.blackHoleAlpha).toBe(0);
    expect(start.sunAlpha).toBe(1);
    expect(start.warpIntensity).toBe(0);
    expect(start.saturnZOffset).toBe(0);

    const quarter = computeScrollJourneyState(0.25);
    const mid = computeScrollJourneyState(0.5);
    const threeQuarters = computeScrollJourneyState(0.75);
    expect(mid.warpIntensity).toBeGreaterThan(0.6);
    expect(mid.saturnAlpha).toBeLessThan(0.1);
    expect(quarter.warpTravel).toBeLessThan(mid.warpTravel);
    expect(mid.warpTravel).toBeLessThan(threeQuarters.warpTravel);
    expect(computeScrollJourneyState(0.5)).toEqual(mid);

    const end = computeScrollJourneyState(1);
    expect(end.saturnAlpha).toBe(0);
    expect(end.blackHoleAlpha).toBe(1);
    expect(end.sunAlpha).toBe(0);
    expect(end.warpIntensity).toBe(0);
    expect(end.blackHoleZOffset).toBe(0);

    const reduced = computeScrollJourneyState(0.5, true);
    expect(reduced.warpIntensity).toBe(0);
    expect(reduced.saturnZOffset).toBe(0);
    expect(reduced.blackHoleZOffset).toBe(0);
  });

  it("aligns directional light vector to apparent Sun position relative to active body", () => {
    const earthLight = computeSunLightDirection([-14, 8, -24], [2.4, -1.6, 0], 1);
    expect(earthLight[2]).toBeGreaterThan(-0.7);
    expect(earthLight[2]).toBeLessThan(-0.45);
    expect(earthLight[0]).toBeLessThan(0);
    const sunDir = computeSunLightDirection([-14, 8, -24], [2.4, -1.6, 0]);
    const len = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
    expect(len).toBeCloseTo(1, 5);
    // Upper-left Sun relative to right-placed planet means -X, +Y, with front-quarter +Z fill
    expect(sunDir[0]).toBeLessThan(0);
    expect(sunDir[1]).toBeGreaterThan(0);
    expect(sunDir[2]).toBeGreaterThan(0);
  });

  it("gates model downloads progressively so only Earth+Sun load at startup", () => {
    const opening = {
      introProgress: 0,
      scrollProgress: 0,
      earthLoaded: false,
      blackHoleRequested: false,
    };
    expect(shouldStartLoadingScene("earth", opening)).toBe(true);
    expect(shouldStartLoadingScene("sun", opening)).toBe(true);
    expect(shouldStartLoadingScene("planetaria", opening)).toBe(false);
    expect(shouldStartLoadingScene("black-hole", opening)).toBe(false);

    const duringOrbit = { ...opening, earthLoaded: true, introProgress: 0.1 };
    expect(shouldStartLoadingScene("planetaria", duringOrbit)).toBe(true);
    expect(shouldStartLoadingScene("black-hole", duringOrbit)).toBe(false);

    expect(shouldStartLoadingScene("black-hole", { ...duringOrbit, scrollProgress: 0.12 })).toBe(
      true,
    );
    expect(
      shouldStartLoadingScene("black-hole", { ...duringOrbit, blackHoleRequested: true }),
    ).toBe(true);
  });

  it("clamps GPU max anisotropy safely into [1, 8] for crisp oblique textures", () => {
    expect(getEffectiveAnisotropy(0)).toBe(1);
    expect(getEffectiveAnisotropy(-4)).toBe(1);
    expect(getEffectiveAnisotropy(Number.NaN)).toBe(1);
    expect(getEffectiveAnisotropy(Number.POSITIVE_INFINITY)).toBe(1);
    expect(getEffectiveAnisotropy(4)).toBe(4);
    expect(getEffectiveAnisotropy(4.9)).toBe(4);
    expect(getEffectiveAnisotropy(16)).toBe(8);
    expect(getEffectiveAnisotropy(32)).toBe(8);
  });
});
