import {
  PAN_RAMP_FRACTION,
  PAN_RAMP_PROGRESS,
  computePanEnvelope,
} from "@/lib/observatory/pan-curve";

export type SceneQuality = "high" | "mobile";
export type WebglSceneKind =
  "earth" | "planetaria" | "galaxias" | "black-hole" | "nebulosas" | "cumulos";

export const SCENE_MODEL_PATHS: Partial<Record<WebglSceneKind, string>> = {
  earth: "/models/earth.glb",
  galaxias: "/models/galaxy.glb",
};

export function getModelUrlForScene(scene: WebglSceneKind): string | null {
  return SCENE_MODEL_PATHS[scene] ?? null;
}

/**
 * Computes a uniform scalar factor that scales a model of `maxExtent` to fit `targetRadius`.
 */
export function computeNormalizedModelScale(maxExtent: number, targetRadius: number): number {
  if (
    !Number.isFinite(maxExtent) ||
    !Number.isFinite(targetRadius) ||
    maxExtent <= 0 ||
    targetRadius <= 0
  ) {
    return 1;
  }
  return (2 * targetRadius) / maxExtent;
}

/**
 * Clamps the hardware max texture anisotropy into `[1, 8]` for crisp oblique sampling
 * on planetary rings and grazing horizon silhouettes.
 */
export function getEffectiveAnisotropy(maxAnisotropy: number): number {
  if (!Number.isFinite(maxAnisotropy) || maxAnisotropy < 1) {
    return 1;
  }
  return Math.min(8, Math.floor(maxAnisotropy));
}

// Gargantua shades the full drawing buffer. Cap that pass at the lab's
// pixel budget while retaining native detail on the Earth and Saturn meshes.
export function getStagePixelRatio(
  width: number,
  height: number,
  deviceRatio: number,
  quality: SceneQuality,
  deepSky: boolean,
): number {
  if (deepSky) return Math.min(deviceRatio, 2, Math.sqrt(2_100_000 / (width * height)));
  return Math.min(deviceRatio, quality === "mobile" ? 1.5 : 2);
}

// Limit ambient motion to 30 fps. A slow GPU gets fewer pixels to shade.
// Interaction, pause and scene changes reset the budget to full detail.
export function createSceneFrameBudget() {
  const interval = 1000 / 30;
  let scale = 1;
  let scheduled = 0;
  let started = 0;
  let count = 0;

  return {
    reset() {
      scale = 1;
      scheduled = started = count = 0;
    },
    sample(now: number, minimumScale = 0.5): number | null {
      if (!count) started = scheduled = now;
      const elapsed = now - started;
      if (count >= 24 || elapsed >= 500) {
        const frameMs = elapsed / count;
        if (frameMs > 42) scale = Math.max(minimumScale, scale * Math.sqrt(interval / frameMs));
        if (frameMs < 26) scale = Math.min(1, scale + 0.05);
        started = now;
        count = 0;
      }
      count++;
      if (now + 0.5 < scheduled) return null;
      scheduled = (now - scheduled >= interval ? now : scheduled) + interval;
      return scale;
    },
  };
}

export interface SceneParticleBuffers {
  readonly glow: Float32Array;
  readonly dust: Float32Array;
  readonly core: Float32Array;
  readonly particleCount: number;
}

export interface OrbitalCameraState {
  readonly yaw: number;
  readonly pitch: number;
  readonly dist: number;
  readonly panY: number;
}

/** `[x, y, z, r, g, b, a, size]` packed per vertex. */
export const PARTICLE_STRIDE_FLOATS = 8;

export interface IntroJourneyState {
  readonly earthAlpha: number;
  readonly earthDist: number;
  readonly earthPanY: number;
  readonly earthPitch: number;
  readonly earthYaw: number;
  readonly earthZOffset: number;
  readonly earthRevealFactor: number;
  readonly fovRad: number;
  readonly saturnAlpha: number;
  readonly saturnArrival: number;
}

export interface ScrollJourneyState {
  readonly panProgress: number;
  readonly panSpeed: number;
  readonly saturnAlpha: number;
  readonly saturnPanFactor: number;
  readonly saturnZOffset: number;
  readonly blackHoleAlpha: number;
  readonly blackHolePanFactor: number;
  readonly blackHoleZOffset: number;
  readonly sunAlpha: number;
  readonly sunPanFactor: number;
  readonly cameraDepthMix: number;
  readonly fovRad: number;
}

export interface ScrollPanPositions {
  readonly saturnPos: Vec3Tuple;
  readonly blackHolePos: Vec3Tuple;
  readonly sunPos: Vec3Tuple;
}

export type Vec3Tuple = readonly [number, number, number];

export interface ResponsiveStageLayout {
  readonly isMobile: boolean;
  readonly earthPos: Vec3Tuple;
  readonly earthRevealPos: Vec3Tuple;
  readonly earthStartDist: number;
  readonly earthPullDist: number;
  readonly earthScale: number;
  readonly saturnPos: Vec3Tuple;
  readonly saturnDist: number;
  readonly saturnScale: number;
  readonly blackHolePos: Vec3Tuple;
  readonly blackHoleDist: number;
  readonly blackHoleScale: number;
  readonly sunPos: Vec3Tuple;
}

export interface ScenePreloadContext {
  readonly introProgress: number;
  readonly scrollProgress: number;
  readonly blackHoleRequested: boolean;
}

type RgbTuple = readonly [number, number, number];

export function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeGaussian(rand: () => number): () => number {
  return () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rand();
    while (v === 0) v = rand();
    return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
  };
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mixRgb(c1: RgbTuple, c2: RgbTuple, t: number): [number, number, number] {
  const clamped = Math.max(0, Math.min(1, t));
  return [lerp(c1[0], c2[0], clamped), lerp(c1[1], c2[1], clamped), lerp(c1[2], c2[2], clamped)];
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function pushVertex(
  out: number[],
  x: number,
  y: number,
  z: number,
  rgb: RgbTuple,
  alpha: number,
  size: number,
): void {
  out.push(x, y, z, rgb[0], rgb[1], rgb[2], alpha, size);
}

function hash3(x: number, y: number, z: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise3D(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  return lerp(
    lerp(lerp(n000, n100, ux), lerp(n010, n110, ux), uy),
    lerp(lerp(n001, n101, ux), lerp(n011, n111, ux), uy),
    uz,
  );
}

function fbm3D(x: number, y: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise3D(x * freq, y * freq, z * freq);
    freq *= 2.07;
    amp *= 0.5;
  }
  return sum;
}

function scaleCount(base: number, quality: SceneQuality): number {
  return quality === "mobile" ? Math.max(8, Math.round(base * 0.42)) : base;
}

function fibonacciSpherePoint(index: number, total: number): [number, number, number] {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const y = 1 - ((index + 0.5) / total) * 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  const theta = goldenAngle * index;
  return [Math.cos(theta) * radius, y, Math.sin(theta) * radius];
}

const STAR_BLUE: RgbTuple = [0.64, 0.83, 1.0];
const STAR_WHITE: RgbTuple = [0.95, 0.97, 1.0];
const STAR_WARM: RgbTuple = [1.0, 0.88, 0.68];
const STAR_AMBER: RgbTuple = [1.0, 0.72, 0.45];

/**
 * Generates the orbital Earth intro sphere with continents, clouds, night city lights, and Fresnel limb.
 */
export function generateEarthIntroData(quality: SceneQuality = "high"): SceneParticleBuffers {
  const rand = createMulberry32(77321);
  const glow: number[] = [];
  const core: number[] = [];

  const radius = 3.2;
  const sunDir: RgbTuple = [0.62, 0.24, 0.75];
  const sunLen = Math.hypot(sunDir[0], sunDir[1], sunDir[2]);
  const lx = sunDir[0] / sunLen;
  const ly = sunDir[1] / sunLen;
  const lz = sunDir[2] / sunLen;

  const oceanDeep: RgbTuple = [0.05, 0.16, 0.42];
  const oceanShelf: RgbTuple = [0.12, 0.4, 0.72];
  const landGreen: RgbTuple = [0.22, 0.38, 0.25];
  const landArid: RgbTuple = [0.58, 0.5, 0.36];
  const polarIce: RgbTuple = [0.9, 0.95, 1.0];
  const cloudColor: RgbTuple = [0.95, 0.97, 1.0];
  const cityAmber: RgbTuple = [1.0, 0.78, 0.38];
  const atmosBlue: RgbTuple = [0.36, 0.78, 1.0];

  const surfaceCount = scaleCount(19500, quality);
  for (let i = 0; i < surfaceCount; i++) {
    const [nx, ny, nz] = fibonacciSpherePoint(i, surfaceCount);
    const elevation = fbm3D(nx * 2.3 + 1.4, ny * 2.3 - 0.8, nz * 2.3 + 2.1, 4);
    const clouds = fbm3D(nx * 3.1 - 4.2, ny * 3.6 + 1.1, nz * 3.1 + 0.5, 3);
    const solarDot = nx * lx + ny * ly + nz * lz;
    const dayFactor = smoothstep(-0.14, 0.42, solarDot);
    const twilight = Math.exp(-Math.pow((solarDot + 0.04) * 5.2, 2));

    let albedo: [number, number, number];
    const polarCap = Math.abs(ny) > 0.78 - elevation * 0.12;
    if (polarCap) {
      albedo = [...polarIce];
    } else if (elevation > 0.54) {
      const aridT = clamp01((0.55 - Math.abs(ny)) * 1.8);
      albedo = mixRgb(landGreen, landArid, aridT * clamp01((elevation - 0.52) * 4.5));
    } else {
      albedo = mixRgb(oceanDeep, oceanShelf, smoothstep(0.32, 0.54, elevation));
    }

    const cloudMask = smoothstep(0.56, 0.78, clouds);
    albedo = mixRgb(albedo, cloudColor, cloudMask * 0.82);

    const lit: [number, number, number] = [
      albedo[0] * (0.04 + dayFactor * 0.94) + twilight * 0.12,
      albedo[1] * (0.05 + dayFactor * 0.95) + twilight * 0.08,
      albedo[2] * (0.09 + dayFactor * 0.92) + twilight * 0.05,
    ];

    pushVertex(
      glow,
      nx * radius,
      ny * radius,
      nz * radius,
      lit,
      0.16 + dayFactor * 0.12,
      0.13 + rand() * 0.05,
    );

    if (dayFactor < 0.08 && elevation > 0.55 && !polarCap && rand() < 0.16) {
      pushVertex(
        core,
        nx * (radius + 0.015),
        ny * (radius + 0.015),
        nz * (radius + 0.015),
        cityAmber,
        0.42 + rand() * 0.48,
        0.045 + rand() * 0.035,
      );
    }
  }

  // Atmospheric Fresnel limb shell (cyan ring visible along orbital horizon)
  const atmoCount = scaleCount(5200, quality);
  for (let i = 0; i < atmoCount; i++) {
    const [nx, ny, nz] = fibonacciSpherePoint(i, atmoCount);
    const solarDot = nx * lx + ny * ly + nz * lz;
    const sunRim = smoothstep(-0.28, 0.48, solarDot);
    const rShell = radius + 0.05 + rand() * 0.09;
    pushVertex(
      glow,
      nx * rShell,
      ny * rShell,
      nz * rShell,
      mixRgb([0.18, 0.48, 0.95], atmosBlue, sunRim),
      0.03 + sunRim * 0.042,
      0.28 + rand() * 0.16,
    );
  }

  return {
    glow: new Float32Array(glow),
    dust: new Float32Array(0),
    core: new Float32Array(core),
    particleCount: (glow.length + core.length) / PARTICLE_STRIDE_FLOATS,
  };
}

/**
 * Generates a 3D banded giant planet with tilted Cassini-division rings and an orbiting moon.
 */
export function generatePlanetData(quality: SceneQuality = "high"): SceneParticleBuffers {
  const rand = createMulberry32(91823);
  const glow: number[] = [];
  const core: number[] = [];

  const planetRadius = 2.08;
  const sunDotVec: RgbTuple = [0.74, 0.34, 0.58];
  const sunLen = Math.hypot(sunDotVec[0], sunDotVec[1], sunDotVec[2]);
  const lx = sunDotVec[0] / sunLen;
  const ly = sunDotVec[1] / sunLen;
  const lz = sunDotVec[2] / sunLen;

  const bandCream: RgbTuple = [0.95, 0.88, 0.72];
  const bandAmber: RgbTuple = [0.84, 0.65, 0.42];
  const bandSlate: RgbTuple = [0.48, 0.58, 0.72];
  const ringIvory: RgbTuple = [0.92, 0.88, 0.8];
  const ringGold: RgbTuple = [0.78, 0.68, 0.52];
  const haloCyan: RgbTuple = [0.56, 0.82, 1.0];

  const bodyCount = scaleCount(13500, quality);
  for (let i = 0; i < bodyCount; i++) {
    const [nx, ny, nz] = fibonacciSpherePoint(i, bodyCount);
    const turbulence = fbm3D(nx * 3.8, ny * 6.5, nz * 3.8, 3);
    const latBand = Math.sin((ny + (turbulence - 0.5) * 0.16) * 18.0) * 0.5 + 0.5;
    const polarT = smoothstep(0.68, 0.98, Math.abs(ny));
    let albedo = mixRgb(bandAmber, bandCream, latBand);
    albedo = mixRgb(albedo, bandSlate, polarT * 0.72);

    const solar = nx * lx + ny * ly + nz * lz;
    const day = smoothstep(-0.14, 0.44, solar);
    const lit: [number, number, number] = [
      albedo[0] * (0.06 + day * 0.94),
      albedo[1] * (0.07 + day * 0.92),
      albedo[2] * (0.1 + day * 0.88),
    ];

    pushVertex(
      glow,
      nx * planetRadius,
      ny * planetRadius * 0.91,
      nz * planetRadius,
      lit,
      0.16 + day * 0.12,
      0.13 + rand() * 0.05,
    );
  }

  // Subtle limb glow
  const atmoCount = scaleCount(2200, quality);
  for (let i = 0; i < atmoCount; i++) {
    const [nx, ny, nz] = fibonacciSpherePoint(i, atmoCount);
    const solar = clamp01(nx * lx + ny * ly + nz * lz);
    pushVertex(
      glow,
      nx * (planetRadius + 0.06),
      ny * (planetRadius + 0.05) * 0.91,
      nz * (planetRadius + 0.06),
      mixRgb(bandAmber, haloCyan, 0.35),
      0.025 + solar * 0.035,
      0.24,
    );
  }

  // Tilted planetary rings with Cassini division gap
  const ringTilt = 0.42;
  const cosT = Math.cos(ringTilt);
  const sinT = Math.sin(ringTilt);
  const ringCount = scaleCount(16000, quality);
  for (let i = 0; i < ringCount; i++) {
    const ringBand = rand();
    // Gap between 3.72 and 3.98 simulates the Cassini Division
    const r = ringBand < 0.58 ? lerp(2.72, 3.72, rand()) : lerp(3.98, 4.95, rand());
    const ang = rand() * Math.PI * 2;
    const px = Math.cos(ang) * r;
    const pyFlat = (rand() - 0.5) * 0.03;
    const pz = Math.sin(ang) * r;
    const ry = pyFlat * cosT - pz * sinT;
    const rz = pyFlat * sinT + pz * cosT;

    const shade = 0.68 + 0.32 * Math.sin(r * 16.0);
    const col = mixRgb(ringGold, ringIvory, shade);
    const isBright = rand() < 0.38;
    pushVertex(
      isBright ? core : glow,
      px,
      ry,
      rz,
      col,
      isBright ? 0.28 + rand() * 0.38 : 0.035 + rand() * 0.03,
      isBright ? 0.045 + rand() * 0.04 : 0.14 + rand() * 0.08,
    );
  }

  // Orbiting icy moon echoing lunar photography within Planetaria
  const moonCenter: RgbTuple = [5.15, 1.05, 1.85];
  const moonRadius = 0.42;
  const moonCount = scaleCount(950, quality);
  for (let i = 0; i < moonCount; i++) {
    const [nx, ny, nz] = fibonacciSpherePoint(i, moonCount);
    const crater = fbm3D(nx * 5.2, ny * 5.2, nz * 5.2, 3);
    const solar = smoothstep(-0.1, 0.5, nx * lx + ny * ly + nz * lz);
    const lunarGrey = 0.52 + crater * 0.38;
    const litMoon: RgbTuple = [
      lunarGrey * (0.1 + solar * 0.9),
      lunarGrey * (0.1 + solar * 0.88),
      lunarGrey * (0.12 + solar * 0.86),
    ];
    pushVertex(
      glow,
      moonCenter[0] + nx * moonRadius,
      moonCenter[1] + ny * moonRadius,
      moonCenter[2] + nz * moonRadius,
      litMoon,
      0.16 + solar * 0.14,
      0.08,
    );
  }

  return {
    glow: new Float32Array(glow),
    dust: new Float32Array(0),
    core: new Float32Array(core),
    particleCount: (glow.length + core.length) / PARTICLE_STRIDE_FLOATS,
  };
}

/**
 * Generates a 4-layer 3D logarithmic spiral galaxy with dark dust lanes and H-II knots.
 */
export function generateGalaxyData(quality: SceneQuality = "high"): SceneParticleBuffers {
  const rand = createMulberry32(42019);
  const randGauss = makeGaussian(rand);

  const glow: number[] = [];
  const dust: number[] = [];
  const core: number[] = [];

  const winding = 2.58;
  const radialScale = 1.32;
  const maxRadius = 6.2;

  const armAngle = (armIdx: number, r: number) =>
    (armIdx / 2) * Math.PI * 2 + winding * Math.log(1 + r * radialScale);

  const coreHot: RgbTuple = [1.0, 0.96, 0.88];
  const coreGold: RgbTuple = [1.0, 0.8, 0.56];
  const armCyan: RgbTuple = [0.46, 0.78, 1.0];
  const armDeep: RgbTuple = [0.24, 0.52, 0.96];
  const hiiRose: RgbTuple = [1.0, 0.25, 0.56];
  const hiiCore: RgbTuple = [1.0, 0.72, 0.88];
  const dustDark: RgbTuple = [0.014, 0.01, 0.018];

  const glowCoreCount = scaleCount(2800, quality);
  for (let i = 0; i < glowCoreCount; i++) {
    const r = Math.pow(rand(), 1.55) * 1.95;
    const ang = rand() * Math.PI * 2;
    const heightScale = 0.46 * Math.exp(-r * 0.82) + 0.06;
    const t = Math.min(1, r / 1.85);
    pushVertex(
      glow,
      Math.cos(ang) * r * 1.12,
      randGauss() * heightScale,
      Math.sin(ang) * r * 0.96,
      mixRgb(coreHot, coreGold, t),
      (0.048 - t * 0.026) * (0.7 + rand() * 0.6),
      lerp(0.55, 0.92, rand()) * (1 - t * 0.22),
    );
  }

  const glowArmCount = scaleCount(6700, quality);
  for (let i = 0; i < glowArmCount; i++) {
    const isPrimary = rand() < 0.76;
    const armIndex = isPrimary ? (rand() < 0.5 ? 0 : 1) : rand() < 0.5 ? 0.52 : 1.48;
    const rNorm = Math.pow(rand(), 0.78);
    const r = 0.48 + rNorm * (maxRadius - 0.65);
    const scatter = (0.24 + r * 0.095) * (isPrimary ? 1 : 1.45);
    const angle = armAngle(armIndex, r) + randGauss() * scatter * 0.55;
    const radOffset = r + randGauss() * (0.14 + r * 0.07);
    const radialT = Math.min(1, radOffset / maxRadius);
    let col = mixRgb(coreGold, armCyan, Math.min(1, radialT * 1.65));
    if (radialT > 0.55) {
      col = mixRgb(col, armDeep, (radialT - 0.55) / 0.45);
    }
    const alphaBase = isPrimary ? 0.034 : 0.019;
    pushVertex(
      glow,
      Math.cos(angle) * radOffset,
      randGauss() * (0.08 + 0.16 * Math.exp(-radOffset * 0.65) + rNorm * 0.035),
      Math.sin(angle) * radOffset,
      col,
      alphaBase * (1 - radialT * 0.48) * (0.7 + rand() * 0.6),
      lerp(0.46, 0.95, rand()),
    );
  }

  const dustCount = scaleCount(4200, quality);
  for (let i = 0; i < dustCount; i++) {
    const armIdx = rand() < 0.5 ? 0 : 1;
    const isMidplaneLane = rand() < 0.22;
    const r = 0.42 + Math.pow(rand(), 0.85) * (maxRadius - 1.0);
    const shockShift = -0.17 / (0.35 + r * 0.28);
    const angle = armAngle(armIdx, r) + shockShift + randGauss() * (isMidplaneLane ? 0.24 : 0.085);
    const rad = r + randGauss() * (0.055 + r * 0.03);
    const radialFade = 1 - Math.min(1, rad / (maxRadius * 0.95));
    const clump = 0.55 + 0.45 * Math.sin(rad * 4.7 + armIdx * 1.9);
    pushVertex(
      dust,
      Math.cos(angle) * rad,
      randGauss() * (isMidplaneLane ? 0.042 : 0.068),
      Math.sin(angle) * rad,
      dustDark,
      (0.042 + radialFade * 0.052) * clump * (0.65 + rand() * 0.7),
      lerp(0.28, 0.62, rand()),
    );
  }

  const coreStarCount = scaleCount(7500, quality);
  for (let i = 0; i < coreStarCount; i++) {
    const r = Math.pow(rand(), 1.9) * 1.95;
    const ang = rand() * Math.PI * 2;
    const t = Math.min(1, r / 1.7);
    const bright = Math.pow(rand(), 2.4);
    pushVertex(
      core,
      Math.cos(ang) * r * 1.1,
      randGauss() * (0.48 * Math.exp(-r * 0.85) + 0.045),
      Math.sin(ang) * r * 0.96,
      mixRgb(coreHot, STAR_WARM, t * 0.85),
      0.32 + bright * 0.65,
      0.048 + bright * 0.115,
    );
  }

  const diskStarCount = scaleCount(25500, quality);
  for (let i = 0; i < diskStarCount; i++) {
    const kind = rand();
    let x = 0;
    let y = 0;
    let z = 0;
    let radialT = 0;

    if (kind < 0.72) {
      const armIdx = rand() < 0.5 ? 0 : 1;
      const r = 0.4 + Math.pow(rand(), 0.76) * (maxRadius - 0.35);
      const angle = armAngle(armIdx, r) + randGauss() * (0.14 + r * 0.075);
      const rad = r + randGauss() * (0.09 + r * 0.055);
      x = Math.cos(angle) * rad;
      z = Math.sin(angle) * rad;
      y = randGauss() * (0.065 + 0.12 * Math.exp(-rad * 0.7) + (rad / maxRadius) * 0.04);
      radialT = Math.min(1, rad / maxRadius);
    } else if (kind < 0.91) {
      const armIdx = rand() < 0.5 ? 0.52 : 1.48;
      const r = 0.9 + Math.pow(rand(), 0.8) * (maxRadius - 0.8);
      const angle = armAngle(armIdx, r) + randGauss() * (0.28 + r * 0.09);
      const rad = r + randGauss() * 0.24;
      x = Math.cos(angle) * rad;
      z = Math.sin(angle) * rad;
      y = randGauss() * (0.08 + 0.08 * Math.exp(-rad * 0.5));
      radialT = Math.min(1, rad / maxRadius);
    } else {
      const ang = rand() * Math.PI * 2;
      const rad = Math.pow(rand(), 0.7) * (maxRadius + 0.9);
      x = Math.cos(ang) * rad;
      z = Math.sin(ang) * rad;
      y = randGauss() * (0.28 * Math.exp(-rad * 0.32) + 0.12);
      radialT = Math.min(1, rad / (maxRadius + 0.9));
    }

    const spec = rand();
    const col =
      spec < 0.44
        ? mixRgb(STAR_BLUE, STAR_WHITE, rand() * 0.55)
        : spec < 0.78
          ? mixRgb(STAR_WHITE, armCyan, radialT * 0.45)
          : spec < 0.93
            ? STAR_WARM
            : STAR_AMBER;
    const spark = Math.pow(rand(), 3.2);
    pushVertex(
      core,
      x,
      y,
      z,
      col,
      (0.22 + spark * 0.78) * (1 - radialT * 0.28),
      0.042 + spark * 0.145,
    );
  }

  const hiiClusters = scaleCount(44, quality);
  const starsPerHii = quality === "mobile" ? 32 : 50;
  for (let c = 0; c < hiiClusters; c++) {
    const armIdx = c % 2;
    const r = 1.05 + Math.pow(rand(), 0.85) * (maxRadius - 1.7);
    const spine = armAngle(armIdx, r) + randGauss() * 0.075;
    const cx = Math.cos(spine) * (r + randGauss() * 0.06);
    const cz = Math.sin(spine) * (r + randGauss() * 0.06);
    const cy = randGauss() * 0.05;

    pushVertex(glow, cx, cy, cz, hiiRose, 0.085, 0.34 + rand() * 0.22);

    for (let j = 0; j < starsPerHii; j++) {
      const spark = Math.pow(rand(), 1.8);
      pushVertex(
        core,
        cx + randGauss() * 0.075,
        cy + randGauss() * 0.032,
        cz + randGauss() * 0.075,
        rand() < 0.25 ? hiiCore : hiiRose,
        0.36 + spark * 0.58,
        0.055 + spark * 0.11,
      );
    }
  }

  return {
    glow: new Float32Array(glow),
    dust: new Float32Array(dust),
    core: new Float32Array(core),
    particleCount: (glow.length + dust.length + core.length) / PARTICLE_STRIDE_FLOATS,
  };
}

/**
 * Generates a 3D ionized emission & reflection nebula with Hα, O-III filaments, and dust pillars.
 */
export function generateNebulaData(quality: SceneQuality = "high"): SceneParticleBuffers {
  const rand = createMulberry32(63109);
  const randGauss = makeGaussian(rand);

  const glow: number[] = [];
  const dust: number[] = [];
  const core: number[] = [];

  const oiiiTeal: RgbTuple = [0.22, 0.78, 0.92];
  const haCrimson: RgbTuple = [0.96, 0.24, 0.52];
  const ionizedGold: RgbTuple = [1.0, 0.72, 0.42];
  const deepViolet: RgbTuple = [0.46, 0.28, 0.84];
  const dustPillar: RgbTuple = [0.015, 0.011, 0.02];

  // Sculpted volumetric lobes
  const lobeCenters: readonly { pos: RgbTuple; spread: RgbTuple; col: RgbTuple }[] = [
    { pos: [0.0, 0.05, 0.0], spread: [1.35, 0.95, 1.25], col: oiiiTeal },
    { pos: [-1.55, 0.42, 0.55], spread: [1.55, 1.05, 1.2], col: haCrimson },
    { pos: [1.65, -0.25, -0.45], spread: [1.65, 1.1, 1.3], col: haCrimson },
    { pos: [0.35, -0.65, 1.1], spread: [1.2, 0.85, 1.0], col: deepViolet },
    { pos: [-0.45, 0.72, -0.9], spread: [1.1, 0.8, 1.0], col: ionizedGold },
  ];

  const gasCount = scaleCount(12500, quality);
  for (let i = 0; i < gasCount; i++) {
    const lobe = lobeCenters[i % lobeCenters.length]!;
    const px = lobe.pos[0] + randGauss() * lobe.spread[0];
    const py = lobe.pos[1] + randGauss() * lobe.spread[1];
    const pz = lobe.pos[2] + randGauss() * lobe.spread[2];
    const warp = fbm3D(px * 0.65, py * 0.65, pz * 0.65, 3) - 0.5;
    const x = px + warp * 1.35;
    const y = py + warp * 1.05;
    const z = pz + warp * 1.35;

    const r = Math.hypot(x, y, z);
    const innerT = clamp01(1 - r / 3.8);
    const tint = mixRgb(lobe.col, oiiiTeal, innerT * 0.45);
    pushVertex(glow, x, y, z, tint, 0.022 + innerT * 0.024, lerp(0.58, 1.18, rand()));
  }

  // Dark molecular dust pillars carving into the glowing core
  const pillarCount = scaleCount(2600, quality);
  for (let i = 0; i < pillarCount; i++) {
    const branch = i % 3;
    const t = rand();
    const bx = branch === 0 ? -1.4 + t * 1.15 : branch === 1 ? 1.55 - t * 1.2 : -0.35 + t * 0.8;
    const by = branch === 0 ? -0.95 + t * 1.0 : branch === 1 ? -0.6 + t * 0.85 : 0.7 - t * 0.6;
    const bz = (rand() - 0.5) * 0.85;
    const width = 0.14 + (1 - t) * 0.18;
    pushVertex(
      dust,
      bx + randGauss() * width,
      by + randGauss() * width * 0.75,
      bz + randGauss() * width,
      dustPillar,
      0.065 + (1 - t) * 0.04,
      lerp(0.32, 0.65, rand()),
    );
  }

  // Trapezium-like embedded newborn blue-white star cluster + surrounding field stars
  const embeddedStars = scaleCount(4800, quality);
  for (let i = 0; i < embeddedStars; i++) {
    const isTrapezium = i < embeddedStars * 0.25;
    const spread = isTrapezium ? 0.85 : 3.2;
    const x = randGauss() * spread;
    const y = randGauss() * spread * 0.72;
    const z = randGauss() * spread;
    const col = isTrapezium ? STAR_BLUE : rand() < 0.35 ? haCrimson : STAR_WHITE;
    const spark = Math.pow(rand(), isTrapezium ? 1.6 : 2.8);
    pushVertex(core, x, y, z, col, 0.3 + spark * 0.68, 0.05 + spark * 0.14);
  }

  return {
    glow: new Float32Array(glow),
    dust: new Float32Array(dust),
    core: new Float32Array(core),
    particleCount: (glow.length + dust.length + core.length) / PARTICLE_STRIDE_FLOATS,
  };
}

/**
 * Generates a 3D Plummer-sphere globular star cluster with resolved giant and blue-straggler stars.
 */
export function generateClusterData(quality: SceneQuality = "high"): SceneParticleBuffers {
  const rand = createMulberry32(55107);
  const glow: number[] = [];
  const core: number[] = [];

  const scaleRadius = 1.15;
  const maxRadius = 5.4;
  const coreCream: RgbTuple = [1.0, 0.94, 0.82];
  const coreGold: RgbTuple = [1.0, 0.79, 0.54];
  const haloBlue: RgbTuple = [0.68, 0.84, 1.0];

  // Soft collective haze at cluster center
  const hazeCount = scaleCount(1800, quality);
  for (let i = 0; i < hazeCount; i++) {
    const u = Math.max(0.02, rand() * 0.94);
    const r = Math.min(2.6, (scaleRadius * 0.7) / Math.sqrt(Math.pow(u, -2 / 3) - 1));
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const t = clamp01(r / 2.4);
    pushVertex(
      glow,
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi),
      r * Math.sin(phi) * Math.sin(theta),
      mixRgb(coreCream, haloBlue, t * 0.6),
      (0.044 - t * 0.028) * (0.7 + rand() * 0.6),
      lerp(0.45, 0.9, rand()),
    );
  }

  // Resolved spherical stars following Plummer density profile
  const starCount = scaleCount(24000, quality);
  for (let i = 0; i < starCount; i++) {
    const u = Math.max(0.008, Math.min(0.96, rand()));
    const r = Math.min(maxRadius, scaleRadius / Math.sqrt(Math.pow(u, -2 / 3) - 1));
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(2 * rand() - 1);
    const x = r * Math.sin(phi) * Math.cos(theta);
    const y = r * Math.cos(phi);
    const z = r * Math.sin(phi) * Math.sin(theta);

    const spectralPick = rand();
    const col =
      spectralPick < 0.22
        ? STAR_BLUE
        : spectralPick < 0.62
          ? coreCream
          : spectralPick < 0.86
            ? coreGold
            : STAR_AMBER;
    const bright = Math.pow(rand(), 2.6);
    const radialWeight = 1 - clamp01(r / maxRadius) * 0.28;
    pushVertex(core, x, y, z, col, (0.28 + bright * 0.72) * radialWeight, 0.044 + bright * 0.145);
  }

  return {
    glow: new Float32Array(glow),
    dust: new Float32Array(0),
    core: new Float32Array(core),
    particleCount: (glow.length + core.length) / PARTICLE_STRIDE_FLOATS,
  };
}

/**
 * Dispatches the requested 3D scene particle generator by category or Earth intro.
 */
export function generateSceneData(
  scene: WebglSceneKind,
  quality: SceneQuality = "high",
): SceneParticleBuffers {
  switch (scene) {
    case "earth":
      return generateEarthIntroData(quality);
    case "planetaria":
      return generatePlanetData(quality);
    case "galaxias":
    case "black-hole":
      return generateGalaxyData(quality);
    case "nebulosas":
      return generateNebulaData(quality);
    case "cumulos":
      return generateClusterData(quality);
  }
}

const STAGE_FOV_RAD = 0.768;
const STAGE_TAN_HALF_FOV = Math.tan(STAGE_FOV_RAD / 2);

/**
 * Computes responsive off-center world placements and camera distances for desktop and mobile,
 * with close orbits for Earth, Saturn, and the left-anchored Gargantua accretion disk.
 */
export function computeResponsiveStageLayout(aspect: number): ResponsiveStageLayout {
  const safeAspect = Math.max(0.42, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9);
  const isMobile = safeAspect < 1.0;

  // Frame the globe by its upper tangent, with its centre below the viewport.
  const earthStartDist = Math.max(5.15, (isMobile ? 3.95 : 6.7) / safeAspect);
  const horizonSlope = STAGE_TAN_HALF_FOV * (isMobile ? 0.14 : 0.7);
  const normalLength = Math.hypot(1, horizonSlope);
  const earthRadius = 3.2;
  const tangentDepth = earthStartDist - (earthRadius * horizonSlope) / normalLength;
  const earthPos: Vec3Tuple = [
    tangentDepth * STAGE_TAN_HALF_FOV * safeAspect * (isMobile ? 1.12 : 0.6),
    earthStartDist * horizonSlope - earthRadius * normalLength,
    0,
  ];
  const sunZ = isMobile ? -56 : -40;
  const sunHalfHeight = (earthStartDist - sunZ) * STAGE_TAN_HALF_FOV;
  const sunPos: Vec3Tuple = [-0.75 * safeAspect * sunHalfHeight, 0.59 * sunHalfHeight, sunZ];

  const saturnDist = isMobile ? 6.25 : 4.85;
  const saturnHalfHeight = saturnDist * STAGE_TAN_HALF_FOV;
  const saturnPos: Vec3Tuple = [
    saturnHalfHeight * safeAspect * (isMobile ? 0.62 : 0.67),
    -saturnHalfHeight * (isMobile ? 0.76 : 0.56),
    0,
  ];

  const blackHoleDist = isMobile ? 3.05 : 1.9;
  // Project the lab's framing into world space so the camera, picking and
  // shader all track the same point during the journey to deep sky.
  const landscape = clamp01((safeAspect - 0.6) / 0.85);
  const x = 0.37 - 0.08 * landscape;
  const y = 0.57 - 0.035 * landscape;
  const blackHoleHeight = 2 * blackHoleDist * STAGE_TAN_HALF_FOV;
  const blackHolePos: Vec3Tuple = [
    blackHoleHeight * safeAspect * (x - 0.5),
    blackHoleHeight * (y - 0.5),
    0,
  ];
  const blackHoleScale = blackHoleHeight * Math.min(0.19 * safeAspect, 0.171);

  if (isMobile) {
    const saturnScale = 0.94;

    return {
      isMobile: true,
      earthPos,
      earthRevealPos: [0.92, -2.05, 0],
      earthStartDist,
      earthPullDist: Math.max(12.2, 6.4 / safeAspect),
      earthScale: 1,
      saturnPos,
      saturnDist,
      saturnScale,
      blackHolePos,
      blackHoleDist,
      blackHoleScale,
      sunPos,
    };
  }

  return {
    isMobile: false,
    earthPos,
    earthRevealPos: [1.85, -0.35, 0],
    earthStartDist,
    earthPullDist: 10.6,
    earthScale: 1.0,
    saturnPos,
    saturnDist,
    saturnScale: 1.0,
    blackHolePos,
    blackHoleDist,
    blackHoleScale,
    sunPos,
  };
}

/** Sweeps Saturn from beyond the camera's right shoulder into its close orbit. */
export function computeSaturnArrivalPosition(
  layout: ResponsiveStageLayout,
  cameraZ: number,
  arrival: number,
): Vec3Tuple {
  const [x, y, z] = layout.saturnPos;
  const ringRadius = 4.55 * layout.saturnScale;
  const remaining = 1 - arrival;
  return [
    x + 1.65 * ringRadius * remaining,
    y - 0.65 * ringRadius * remaining,
    lerp(cameraZ + 1.25 * ringRadius, z, arrival),
  ];
}

/**
 * Moves from a close Earth orbit to Saturn while keeping the camera's field of view fixed.
 */
export function computeIntroJourneyState(
  rawProgress: number,
  reducedMotion = false,
): IntroJourneyState {
  const t = clamp01(rawProgress);

  if (reducedMotion) {
    const fade = smoothstep(0.15, 0.85, t);
    return {
      earthAlpha: 1 - fade,
      earthDist: 4.95,
      earthPanY: 0,
      earthPitch: 0,
      earthYaw: 0,
      earthZOffset: 0,
      earthRevealFactor: 0,
      fovRad: STAGE_FOV_RAD,
      saturnAlpha: fade,
      saturnArrival: 1,
    };
  }

  // Phase 1 (0..0.34): Brief dwell in low Earth orbit, then pull back to reveal the planet
  const earthRevealFactor = smoothstep(0.08, 0.34, t);
  const launch = Math.pow(smoothstep(0.28, 0.56, t), 1.8);
  const earthZOffset = -38.0 * launch + 0;
  const earthAlpha = 1 - smoothstep(0.38, 0.55, t);

  // Saturn is fully opaque by the time its rings enter the frame from the right.
  const saturnAlpha = smoothstep(0.54, 0.61, t);
  const saturnArrival = 1 - Math.pow(1 - clamp01((t - 0.62) / 0.38), 3);

  return {
    earthAlpha,
    earthDist: lerp(4.95, 10.6, earthRevealFactor),
    earthPanY: 0,
    earthPitch: 0,
    earthYaw: 0,
    earthZOffset,
    earthRevealFactor,
    fovRad: STAGE_FOV_RAD,
    saturnAlpha,
    saturnArrival,
  };
}

/** Keeps the Sun's appearance continuous across the handoff from Earth to Saturn. */
export function computeSolarAppearance(introProgress: number, visibility: number) {
  const approach = smoothstep(0.08, 0.92, introProgress);
  return {
    opacity: visibility * lerp(1, 0.76, approach),
    lensLook: 1 - approach,
    ghostOpacity: visibility * (1 - smoothstep(0.05, 0.44, introProgress)),
  };
}

/**
 * Computes the bidirectional lateral camera pan between Planetario (Saturn, `0`)
 * and Cielo profundo (Black Hole, `1`) across the starfield.
 */
export function computeScrollJourneyState(
  rawProgress: number,
  reducedMotion = false,
): ScrollJourneyState {
  const t = clamp01(rawProgress);

  if (reducedMotion) {
    return {
      panProgress: 0,
      panSpeed: 0,
      saturnAlpha: 1 - smoothstep(0.16, 0.46, t),
      saturnPanFactor: 0,
      saturnZOffset: 0,
      blackHoleAlpha: smoothstep(0.54, 0.84, t),
      blackHolePanFactor: 0,
      blackHoleZOffset: 0,
      sunAlpha: 1 - smoothstep(0.16, 0.46, t),
      sunPanFactor: 0,
      cameraDepthMix: smoothstep(0.46, 0.54, t),
      fovRad: STAGE_FOV_RAD,
    };
  }

  const { panProgress, panSpeed } = computePanEnvelope(t, false);
  const saturnPanFactor = clamp01(panProgress / PAN_RAMP_PROGRESS);
  const saturnAlpha = 1 - smoothstep(PAN_RAMP_FRACTION, PAN_RAMP_FRACTION + 0.03, t);
  const blackHolePanFactor = clamp01((1 - panProgress) / PAN_RAMP_PROGRESS);
  const blackHoleAlpha = smoothstep(1 - PAN_RAMP_FRACTION - 0.03, 1 - PAN_RAMP_FRACTION, t);
  const sunPanFactor = saturnPanFactor;
  const sunAlpha = 1 - smoothstep(0.15, 0.34, t);
  const cameraDepthMix = smoothstep(0.44, 0.56, t);

  return {
    panProgress,
    panSpeed,
    saturnAlpha,
    saturnPanFactor,
    saturnZOffset: 0,
    blackHoleAlpha,
    blackHolePanFactor,
    blackHoleZOffset: 0,
    sunAlpha,
    sunPanFactor,
    cameraDepthMix,
    fovRad: STAGE_FOV_RAD,
  };
}

/**
 * Computes lateral world positions for Saturn, the Black Hole, and the distant Sun during
 * a horizontal pan transition so bodies exit past the left edge and enter cleanly from the right.
 */
export function computeScrollPanPositions(
  layout: ResponsiveStageLayout,
  aspect: number,
  scroll: ScrollJourneyState,
): ScrollPanPositions {
  const safeAspect = Math.max(0.42, Number.isFinite(aspect) && aspect > 0 ? aspect : 16 / 9);

  // Clear rings plus orbiting moons (Mimas ~5.88, Enceladus ~7.57) past the left edge.
  const saturnOrbitRadius = 7.8 * layout.saturnScale;
  const saturnMaxDepth = layout.saturnDist + saturnOrbitRadius * 0.65;
  const saturnMaxHalfWidth = saturnMaxDepth * STAGE_TAN_HALF_FOV * safeAspect;
  const saturnOffscreenLeftX = -(saturnMaxHalfWidth + saturnOrbitRadius * 1.04);

  // Keep the entire disk off screen until arrival, including the faint outer gas.
  const bhHalfWidth = layout.blackHoleDist * STAGE_TAN_HALF_FOV * safeAspect;
  const bhClearanceRadius = 8.6 * layout.blackHoleScale;
  const blackHoleOffscreenRightX = bhHalfWidth + bhClearanceRadius;

  const sunDepthFromSaturn = layout.saturnDist - layout.sunPos[2];
  const sunHalfWidth = sunDepthFromSaturn * STAGE_TAN_HALF_FOV * safeAspect;
  const sunOffscreenLeftX = layout.sunPos[0] - 1.9 * sunHalfWidth;

  return {
    saturnPos: [
      lerp(layout.saturnPos[0], saturnOffscreenLeftX, scroll.saturnPanFactor),
      layout.saturnPos[1],
      layout.saturnPos[2] + scroll.saturnZOffset,
    ],
    blackHolePos: [
      lerp(layout.blackHolePos[0], blackHoleOffscreenRightX, scroll.blackHolePanFactor),
      layout.blackHolePos[1],
      layout.blackHolePos[2] + scroll.blackHoleZOffset,
    ],
    sunPos: [
      lerp(layout.sunPos[0], sunOffscreenLeftX, scroll.sunPanFactor),
      layout.sunPos[1],
      layout.sunPos[2],
    ],
  };
}

/**
 * Keeps Earth's twilight framing and brings Saturn into alignment with the visible Sun.
 */
export function computeSunLightDirection(
  sunPos: Vec3Tuple,
  bodyPos: Vec3Tuple,
  earthVisibility = 0,
  saturnVisibility = 0,
): Vec3Tuple {
  const dx = sunPos[0] - bodyPos[0];
  const dy = sunPos[1] - bodyPos[1];
  const xyMag = Math.hypot(dx, dy) || 1;
  const framedDepth = xyMag * (0.01 - 0.74 * earthVisibility);
  const dz = lerp(framedDepth, sunPos[2] - bodyPos[2], saturnVisibility);
  const len = Math.hypot(dx, dy, dz) || 1;
  return [dx / len, dy / len, dz / len];
}

/**
 * Enforces staged model loading: Earth during the intro, Saturn on departure, and
 * Black Hole only once the user starts scrolling toward Cielo profundo or hovers/selects it.
 */
export function shouldStartLoadingScene(scene: WebglSceneKind, ctx: ScenePreloadContext): boolean {
  switch (scene) {
    case "earth":
      return ctx.introProgress < 1;
    case "planetaria":
      return ctx.introProgress > 0;
    case "black-hole":
      return ctx.scrollProgress >= 0.08 || ctx.blackHoleRequested;
    default:
      return false;
  }
}

/**
 * Exponentially damps orbital camera coordinates toward a target pose.
 */
export function stepOrbitalCamera(
  current: OrbitalCameraState,
  target: OrbitalCameraState,
  dtSeconds: number,
  smoothing = 8.5,
): OrbitalCameraState {
  if (dtSeconds <= 0) return current;
  const factor = 1 - Math.exp(-smoothing * Math.min(0.1, dtSeconds));
  return {
    yaw: lerp(current.yaw, target.yaw, factor),
    pitch: lerp(current.pitch, target.pitch, factor),
    dist: lerp(current.dist, target.dist, factor),
    panY: lerp(current.panY, target.panY, factor),
  };
}

/**
 * Computes eased `[0, 1]` progress for the Earth orbital pull-back sequence.
 */
export function computeEarthIntroProgress(elapsedSeconds: number, durationSeconds = 2.6): number {
  if (durationSeconds <= 0) return 1;
  const raw = clamp01(elapsedSeconds / durationSeconds);
  // Cubic ease-in-out
  return raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
}

/**
 * Returns the Y-axis spin multiplier for a 3D scene (`-1` reverses galaxy rotation so spiral arms trail naturally).
 */
export function getSceneSpinDirection(scene: WebglSceneKind): 1 | -1 {
  return scene === "galaxias" ? -1 : 1;
}
