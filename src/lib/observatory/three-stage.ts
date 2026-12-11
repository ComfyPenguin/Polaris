import * as THREE from "three";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  type OrbitalCameraState,
  type SceneQuality,
  type WebglSceneKind,
  computeNormalizedModelScale,
} from "@/lib/observatory/webgl-scenes";

export const SUN_POSITION = new THREE.Vector3(22, 9, 10);
export const SUN_DIRECTION = SUN_POSITION.clone().normalize();
export const OBSERVATORY_ENV_INTENSITY = 0.14;

export const TARGET_RADII: Record<WebglSceneKind, number> = {
  earth: 3.2,
  planetaria: 4.55,
  galaxias: 6.0,
  "black-hole": 4.65,
  nebulosas: 4.8,
  cumulos: 4.8,
};

export interface ObservatoryLights {
  readonly keyLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly rimLight: THREE.DirectionalLight;
  readonly bhCoreLight: THREE.PointLight;
}

export interface BlackHolePostProcessMix {
  readonly envIntensity: number;
  readonly exposure: number;
  readonly bloomStrength: number;
  readonly coreLightIntensity: number;
  readonly gradeIntensity: number;
}

export interface LoadedSceneEntry {
  readonly advanceCloudRotation?: (elapsedSeconds: number) => void;
  readonly updateShaderUniforms?: (camera: THREE.PerspectiveCamera, elapsedSeconds: number) => void;
  readonly pivot: THREE.Group;
  readonly spinTarget: THREE.Group;
}

export interface ModelGeometryStats {
  readonly triangles: number;
  readonly instances: number;
  readonly meshCount: number;
}

const EARTH_ATMOS_VERTEX_SHADER = `
  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const EARTH_ATMOS_FRAGMENT_SHADER = `
  uniform vec3 uSunDir;
  uniform float uOpacity;

  varying vec3 vWorldNormal;
  varying vec3 vViewDir;

  void main() {
    float ndotv = clamp(dot(normalize(vWorldNormal), normalize(vViewDir)), 0.0, 1.0);
    float rim = pow(1.0 - ndotv, 2.85);
    float sunSide = smoothstep(-0.25, 0.55, dot(normalize(vWorldNormal), normalize(uSunDir)));
    vec3 col = mix(vec3(0.16, 0.45, 0.95), vec3(0.45, 0.80, 1.0), sunSide);
    float alpha = rim * (0.08 + 0.92 * sunSide) * 0.92 * uOpacity;
    gl_FragColor = vec4(col, alpha);
  }
`;

/**
 * Generates a crisp radial sprite texture for background starfields and point-cloud galaxies.
 */
export function createStarSpriteTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const texCanvas = document.createElement("canvas");
  texCanvas.width = 64;
  texCanvas.height = 64;
  const ctx = texCanvas.getContext("2d");
  if (!ctx) return null;

  const grad = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, "rgba(255, 255, 255, 1)");
  grad.addColorStop(0.18, "rgba(255, 255, 255, 0.58)");
  grad.addColorStop(0.5, "rgba(255, 255, 255, 0.1)");
  grad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);

  const texture = new THREE.CanvasTexture(texCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/** Draws the distant solar disc and realistic optical lens glare at a fixed apparent angular size. */
export function createSolarDisc() {
  const haloRatio = 36;
  const discWidth = 2 * Math.tan(THREE.MathUtils.degToRad(0.53) / 2);
  const width = discWidth * haloRatio;
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: true,
    uniforms: {
      uOpacity: { value: 1 },
      uHaloRatio: { value: haloRatio },
      uLensLook: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 center = modelViewMatrix * vec4(0., 0., 0., 1.);
        center.xy += position.xy * -center.z;
        gl_Position = projectionMatrix * center;
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform float uOpacity, uHaloRatio, uLensLook;

      // Moffat / inverse-power-law scattering models real glass veiling glare without Gaussian plateaus.
      vec2 opticalAureole(float r, float innerScale, float outerScale) {
        float r2 = r * r;
        float inner = 1.0 / pow(1.0 + r2 / (innerScale * innerScale), 1.7);
        float outer = 1.0 / pow(1.0 + r2 / (outerScale * outerScale), 1.38);
        return vec2(inner, outer);
      }

      // Straight-line aperture diffraction spike with constant narrow perpendicular thickness and
      // subtle Fraunhofer spectral dispersion (longer wavelengths diffract slightly farther).
      vec3 diffractionSpike(vec2 p, vec2 axis, float halfWidth, float lengthScale, float pixelSize) {
        float along = abs(dot(p, axis));
        float perp = abs(p.x * (-axis.y) + p.y * axis.x);
        float w = max(halfWidth, 0.7 * pixelSize) + 0.012 * along;
        float crossProfile = exp(-pow(perp / w, 1.35));
        vec3 longitudinal = vec3(
          1.0 / pow(1.0 + along / (lengthScale * 1.08), 2.15),
          1.0 / pow(1.0 + along / lengthScale, 2.2),
          1.0 / pow(1.0 + along / (lengthScale * 0.92), 2.25)
        );
        return longitudinal * crossProfile;
      }

      void main() {
        vec2 p = (vUv * 2.0 - 1.0) * uHaloRatio;
        float r = length(p);
        float pixelSize = max(fwidth(r), 0.02);
        float edge = 0.5 * pixelSize;
        float disc = 1.0 - smoothstep(1.0 - edge, 1.0 + edge, r);
        float distantDisc = 1.0 - smoothstep(0.42 - edge, 0.42 + edge, r);
        float edgeFade = 1.0 - smoothstep(0.58 * uHaloRatio, uHaloRatio, r);

        // 3 axes (6 delicate spikes) matching the hexagonal lens aperture in createSolarLensFlareShader.
        vec2 axis0 = vec2(0.9759, 0.2181);
        vec2 axis1 = vec2(-0.6768, 0.7362);
        vec2 axis2 = vec2(-0.2991, -0.9542);

        // Earth orbital camera view (uLensLook = 1): piercing incandescent core + silky warm-to-cool
        // optical aureole + whisper-thin hexagonal aperture diffraction lines.
        float earthCore = 15.0 * exp(-0.82 * r * r) + 3.2 * exp(-0.20 * r * r);
        vec2 earthHalo = opticalAureole(r, 2.35, 6.2);
        vec3 earthSpikes =
          diffractionSpike(p, axis0, 0.095, 6.8, pixelSize) * 1.0 +
          diffractionSpike(p, axis1, 0.09, 5.2, pixelSize) * 0.76 +
          diffractionSpike(p, axis2, 0.09, 4.8, pixelSize) * 0.68;
        float spikeEnvelope = smoothstep(0.7, 2.5, r) * (1.0 - smoothstep(0.44 * uHaloRatio, 0.88 * uHaloRatio, r));

        vec3 earthRadiance =
          vec3(1.0, 0.99, 0.96) * (earthCore + disc * 6.5) +
          vec3(1.0, 0.93, 0.80) * (1.42 * earthHalo.x) +
          vec3(0.72, 0.82, 1.0) * (0.34 * earthHalo.y) +
          vec3(0.98, 0.96, 0.94) * earthSpikes * (0.145 * spikeEnvelope);
        earthRadiance *= edgeFade;

        // Distant outer-solar-system view at Saturn (uLensLook = 0): smaller, razor-crisp diamond
        // solar pinpoint with tight warm-ivory aureole and subtle crystalline hairline glint.
        float saturnCore = 10.5 * exp(-3.4 * r * r) + 1.65 * exp(-0.72 * r * r);
        vec2 saturnHalo = opticalAureole(r, 0.72, 2.35);
        vec3 saturnSpikes =
          diffractionSpike(p, axis0, 0.06, 3.1, pixelSize) * 1.0 +
          diffractionSpike(p, axis1, 0.055, 2.4, pixelSize) * 0.72 +
          diffractionSpike(p, axis2, 0.055, 2.2, pixelSize) * 0.64;
        float saturnFade = 1.0 - smoothstep(8.5, 15.0, r);
        float saturnSpikeEnv = smoothstep(0.35, 1.2, r) * (1.0 - smoothstep(4.5, 10.0, r));

        vec3 saturnRadiance =
          vec3(1.0, 0.99, 0.96) * (saturnCore + distantDisc * 7.0) +
          vec3(1.0, 0.92, 0.78) * (0.76 * saturnHalo.x) +
          vec3(0.74, 0.83, 0.98) * (0.14 * saturnHalo.y) +
          vec3(0.98, 0.96, 0.95) * saturnSpikes * (0.095 * saturnSpikeEnv);
        saturnRadiance *= saturnFade;

        vec3 radiance = mix(saturnRadiance, earthRadiance, uLensLook);
        // Output linear HDR radiance before tone mapping in either render path.
        gl_FragColor = vec4(radiance * uOpacity, 0.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const disc = new THREE.Mesh(new THREE.PlaneGeometry(width, width), material);
  // Its vertices expand with camera depth, beyond the geometry's local bounding sphere.
  disc.frustumCulled = false;
  return disc;
}

/** Composites internal lens reflections along the line from the source through the frame center. */
export function createSolarLensFlareShader() {
  return {
    name: "SolarLensFlare",
    uniforms: {
      tDiffuse: { value: null as THREE.Texture | null },
      sunNdc: { value: new THREE.Vector3() },
      aspect: { value: 1 },
      intensity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      varying vec2 vUv;
      uniform sampler2D tDiffuse;
      uniform vec3 sunNdc;
      uniform float aspect, intensity;

      float apertureGhost(vec2 offset, float radius) {
        vec2 p = abs(offset / radius);
        float hexagon = max(p.x, dot(p, vec2(0.5, 0.866)));
        float d = mix(hexagon, length(p), 0.38);
        return (1. - smoothstep(0.55, 1.10, d)) * (0.8 + 0.2 * smoothstep(0.45, 0.8, d));
      }

      float softGhost(vec2 offset, float radius) {
        vec2 p = offset / radius;
        return exp(-2. * dot(p, p));
      }

      void main() {
        vec4 scene = texture2D(tDiffuse, vUv);
        vec2 scale = vec2(aspect, 1.);
        vec2 source = sunNdc.xy * 0.5 * scale;
        vec2 p = (vUv - 0.5) * scale;
        vec2 axis = -source;

        vec3 flare = vec3(0.14, 0.17, 0.052) * apertureGhost(p - (source + 0.30 * axis), 0.030);
        flare += vec3(0.098, 0.064, 0.058) * apertureGhost(p - (source + 0.52 * axis), 0.019);
        flare += vec3(0.10, 0.075, 0.033) * softGhost(p - (source + 1.22 * axis), 0.008);
        flare += vec3(0.075, 0.05, 0.016) * softGhost(p - (source + 1.32 * axis), 0.006);
        flare += vec3(0.031, 0.036, 0.093) * softGhost(p - (source + 1.50 * axis), 0.112);
        flare += vec3(0.038, 0.067, 0.025) * apertureGhost(p - (source + 1.63 * axis), 0.063);
        flare += vec3(0.019, 0.127, 0.082) * softGhost(p - (source + 1.67 * axis), 0.029);
        flare += vec3(0.101, 0.061, 0.015) * apertureGhost(p - (source + 1.94 * axis), 0.026);
        flare += vec3(0.018, 0.069, 0.057) * softGhost(p - (source + 2.17 * axis), 0.043);

        gl_FragColor = vec4(scene.rgb + (1. - scene.rgb) * flare * intensity, scene.a);
      }
    `,
  };
}

export function updateSolarLensFlare(
  uniforms: ReturnType<typeof createSolarLensFlareShader>["uniforms"],
  sunPosition: THREE.Vector3,
  camera: THREE.PerspectiveCamera,
  opacity: number,
): boolean {
  uniforms.intensity.value = 0;
  if (opacity <= 0.005) return false;

  camera.updateMatrixWorld();
  const projected = uniforms.sunNdc.value.copy(sunPosition).project(camera);
  if (Math.abs(projected.z) > 1) return false;

  const edge = Math.max(Math.abs(projected.x), Math.abs(projected.y));
  uniforms.aspect.value = camera.aspect;
  uniforms.intensity.value = opacity * (1 - THREE.MathUtils.smoothstep(edge, 0.86, 1));
  return uniforms.intensity.value > 0.005;
}

/**
 * Bakes a lightweight space-calibrated PMREM environment map for specular depth.
 */
export function createSpaceEnvironmentTexture(
  renderer: THREE.WebGLRenderer,
): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(0x02040a);

  const keyPatch = new THREE.Mesh(
    new THREE.SphereGeometry(4, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(6.0, 5.4, 4.5) }),
  );
  keyPatch.position.copy(SUN_DIRECTION).multiplyScalar(25);
  envScene.add(keyPatch);

  const bouncePatch = new THREE.Mesh(
    new THREE.SphereGeometry(6, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.35, 0.55, 1.0) }),
  );
  bouncePatch.position.set(-16, -6, -12);
  envScene.add(bouncePatch);

  const zenithPatch = new THREE.Mesh(
    new THREE.SphereGeometry(5, 16, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.42, 0.62, 0.95) }),
  );
  zenithPatch.position.set(0, 20, -4);
  envScene.add(zenithPatch);

  const pmrem = new THREE.PMREMGenerator(renderer);
  const renderTarget = pmrem.fromScene(envScene, 0.04);
  pmrem.dispose();
  disposeObjectTree(envScene);
  return renderTarget;
}

/**
 * Configures color management, ACES Filmic tone mapping, and soft shadows identically
 * across both the main hero stage and the controlled A/B comparator.
 */
export function configureObservatoryRenderer(renderer: THREE.WebGLRenderer): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.03;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x000000, 0);
}

/**
 * Adds the shared solar key light, subtle night-preserving cosmic fill, and faint rim light.
 */
export function createObservatoryLights(scene: THREE.Scene): ObservatoryLights {
  const keyLight = new THREE.DirectionalLight(0xfff5e8, 2.85);
  keyLight.position.copy(SUN_POSITION);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 6;
  keyLight.shadow.camera.far = 48;
  keyLight.shadow.camera.left = -6.5;
  keyLight.shadow.camera.right = 6.5;
  keyLight.shadow.camera.top = 6.5;
  keyLight.shadow.camera.bottom = -6.5;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.015;
  scene.add(keyLight);
  scene.add(keyLight.target);

  const hemiLight = new THREE.HemisphereLight(0x5b8ce6, 0x060912, 0.06);
  scene.add(hemiLight);

  const rimLight = new THREE.DirectionalLight(0x82bfff, 0.14);
  rimLight.position.set(-16, -4, -12);
  scene.add(rimLight);

  const bhCoreLight = new THREE.PointLight(0xffd9a0, 0, 0, 0);
  scene.add(bhCoreLight);

  return { keyLight, hemiLight, rimLight, bhCoreLight };
}

/**
 * Computes Black Hole HDR Bloom, color-grading, exposure, environment intensity, and central
 * point-light scalars from `black-hole` visibility (`0` leaves Earth and Saturn untouched).
 */
export function computeBlackHolePostProcessMix(rawAlpha: number): BlackHolePostProcessMix {
  const t = Math.max(0, Math.min(1, Number.isFinite(rawAlpha) ? rawAlpha : 0));
  return {
    envIntensity: OBSERVATORY_ENV_INTENSITY + (0.72 - OBSERVATORY_ENV_INTENSITY) * t,
    exposure: 1.03 + (1.08 - 1.03) * t,
    bloomStrength: 0.48 * t,
    coreLightIntensity: 1.65 * t,
    gradeIntensity: t,
  };
}

/** Keeps the sunlit crescent exposed while letting Saturn's night side fall into shadow. */
export function computeSaturnPostProcessMix(visibility: number) {
  const weight = THREE.MathUtils.clamp(visibility, 0, 1);
  return {
    weight,
    environmentScale: THREE.MathUtils.lerp(1, 0.24, weight),
    fillScale: THREE.MathUtils.lerp(1, 0.12, weight),
    bloomStrength: 0.1 * weight,
    sunIntensity: THREE.MathUtils.lerp(2.85, 2.6, weight),
  };
}

// Viewer settings published with Earth & Moon — Our Only Home.
export function computeEarthPostProcessMix(visibility: number) {
  const weight = THREE.MathUtils.clamp(visibility, 0, 1);
  return {
    bloom: 1.109 * weight,
    sharpen: 0.887656 * weight,
    saturation: 1 + weight,
    exposure: THREE.MathUtils.lerp(1.03, 0.975745, weight),
  };
}

export function createEarthGradeShader() {
  return {
    name: "EarthGrade",
    uniforms: {
      tDiffuse: { value: null as THREE.Texture | null },
      earthCenter: { value: new THREE.Vector3() },
      earthRadius: { value: 1 },
      halfFrustum: { value: new THREE.Vector2() },
      texel: { value: new THREE.Vector2() },
      bloom: { value: 0 },
      sharpen: { value: 0 },
      saturation: { value: 1 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform vec2 texel, halfFrustum;
      uniform vec3 earthCenter;
      uniform float earthRadius;
      uniform float bloom, sharpen, saturation;
      varying vec2 vUv;
      void main() {
        vec4 center = texture2D(tDiffuse, vUv);
        vec3 ray = normalize(vec3((vUv * 2. - 1.) * halfFrustum, -1.));
        float distanceToAxis = length(cross(earthCenter, ray));
        float surface = 1. - smoothstep(earthRadius, earthRadius * 1.08, distanceToAxis);
        if (surface <= 0.) { gl_FragColor = center; return; }
        vec3 neighbors = (texture2D(tDiffuse, vUv + vec2(texel.x, 0.)).rgb
                        + texture2D(tDiffuse, vUv - vec2(texel.x, 0.)).rgb
                        + texture2D(tDiffuse, vUv + vec2(0., texel.y)).rgb
                        + texture2D(tDiffuse, vUv - vec2(0., texel.y)).rgb) * 0.25;
        vec3 color = center.rgb + sharpen * clamp(center.rgb - neighbors, -0.07, 0.07);
        color += 0.18 * bloom * neighbors * neighbors;
        float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
        // Preserve the hue of already bright, saturated city lights.
        float chroma = max(color.r, max(color.g, color.b)) - min(color.r, min(color.g, color.b));
        float gain = mix(saturation, 1., smoothstep(0.35, 0.8, chroma));
        vec3 graded = clamp(mix(vec3(luma), color, gain), 0., 1.);
        gl_FragColor = vec4(mix(center.rgb, graded, surface), center.a);
      }
    `,
  };
}

/**
 * Creates the full-screen warm golden Color Balance + subtle radial chromatic aberration shader
 * replicating Sketchfab's Black Hole look while preserving the black sky.
 */
export function createBlackHoleGradeShader() {
  return {
    name: "PolarisBlackHoleGradeShader",
    uniforms: {
      tDiffuse: { value: null as THREE.Texture | null },
      uIntensity: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse;
      uniform float uIntensity;
      varying vec2 vUv;

      void main() {
        vec4 base = texture2D(tDiffuse, vUv);
        if (uIntensity <= 0.001) {
          gl_FragColor = base;
          return;
        }

        float baseLuma = dot(base.rgb, vec3(0.2126, 0.7152, 0.0722));
        float blackProtect = smoothstep(0.04, 0.14, baseLuma);

        vec2 radialOffset = (vUv - vec2(0.5)) * (0.0025 * uIntensity * blackProtect);
        vec3 col = vec3(
          texture2D(tDiffuse, vUv + radialOffset).r,
          base.g,
          texture2D(tDiffuse, vUv - radialOffset).b
        );

        float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float greenExcess = max(0.0, col.g - max(col.r, col.b) * 0.92);
        vec3 tamed = vec3(
          col.r + greenExcess * 0.65,
          col.g - greenExcess * 0.25,
          col.b
        );

        float midBand = smoothstep(0.04, 0.28, luma) * (1.0 - smoothstep(0.65, 0.98, luma));
        vec3 warmMul = mix(vec3(1.0), vec3(1.24, 0.96, 0.60), midBand);
        vec3 graded = clamp(tamed * warmMul, 0.0, 1.0);
        gl_FragColor = vec4(mix(base.rgb, graded, clamp(uIntensity, 0.0, 1.0)), base.a);
      }
    `,
  };
}

/**
 * Aligns the directional sunlight and shadow frustum with the active planet and distant Sun direction.
 */
export function updateObservatorySunLight(
  lights: ObservatoryLights,
  sunDir: THREE.Vector3,
  targetPos: THREE.Vector3,
): void {
  const unitDir = sunDir.clone().normalize();
  lights.keyLight.target.position.copy(targetPos);
  lights.keyLight.target.updateMatrixWorld();
  lights.keyLight.position.copy(targetPos).addScaledVector(unitDir, 26);
  lights.rimLight.position.copy(targetPos).addScaledVector(unitDir, -20);
}

/**
 * Patches `MeshStandardMaterial` emissive shading so Earth city lights shine exclusively on
 * the night hemisphere with a smooth twilight transition along the solar terminator.
 */
export function applyEarthNightTerminatorShader(
  mat: THREE.MeshStandardMaterial,
  sunDir: THREE.Vector3,
): void {
  const sunDirUniform = { value: sunDir.clone().normalize() };
  mat.userData.sunDirUniform = sunDirUniform;
  mat.customProgramCacheKey = () =>
    mat.name === "Planet" ? "polaris-earth-ocean-night" : "polaris-earth-night-terminator-v1";
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = sunDirUniform;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vEarthWorldNormal;")
      .replace(
        "#include <beginnormal_vertex>",
        "#include <beginnormal_vertex>\nvEarthWorldNormal = normalize(mat3(modelMatrix) * objectNormal);",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform vec3 uSunDir;\nvarying vec3 vEarthWorldNormal;",
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        float polarisSolarDot = dot(normalize(vEarthWorldNormal), normalize(uSunDir));
        float polarisNightMask = 1.0 - smoothstep(-0.18, 0.12, polarisSolarDot);
        totalEmissiveRadiance *= polarisNightMask * 4.2;`,
      );
    if (mat.name === "Planet") {
      // Preserve the broad ocean glint on the day side.
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <roughnessmap_fragment>",
        "#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.32);",
      );
    }
  };
  mat.needsUpdate = true;
}

/**
 * Tunes Saturn's instanced ring boulders (`saturn2_A`) as sunlit crystalline ice fragments
 * with shadow-masked backlit translucency and view-dependent specular glints.
 */
function applySaturnRingRockGlintShader(mat: THREE.MeshStandardMaterial): void {
  mat.side = THREE.FrontSide;
  mat.roughness = 0.3;
  mat.metalness = 0.06;
  mat.customProgramCacheKey = () => "polaris-saturn-ring-rocks-glint-v1";
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vPolarisRockFacetView;
        varying vec2 vPolarisRockSeed;
        vec3 polarisRockHash3(vec3 p) {
          vec3 q = fract(p * vec3(0.01031, 0.01030, 0.00973));
          q += dot(q, q.yxz + 33.33);
          return fract((q.xxy + q.yxx) * q.zyx);
        }`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        #ifdef USE_INSTANCING
          vec3 polarisRockAnchor = instanceMatrix[3].xyz;
        #else
          vec3 polarisRockAnchor = position;
        #endif
        vec3 polarisRockHash = polarisRockHash3(polarisRockAnchor);
        float polarisFacetPhi = polarisRockHash.x * 6.2831853;
        float polarisFacetZ = polarisRockHash.y * 2.0 - 1.0;
        float polarisFacetR = sqrt(max(1.0 - polarisFacetZ * polarisFacetZ, 0.0));
        vec3 polarisLocalFacet = vec3(
          polarisFacetR * cos(polarisFacetPhi),
          polarisFacetR * sin(polarisFacetPhi),
          polarisFacetZ
        );
        vPolarisRockFacetView = normalize(normalMatrix * polarisLocalFacet);
        vPolarisRockSeed = vec2(
          polarisRockHash.z,
          fract(polarisRockHash.x * 17.31 + polarisRockHash.y * 31.17)
        );`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec3 vPolarisRockFacetView;
        varying vec2 vPolarisRockSeed;`,
      )
      .replace(
        "#include <shadowmap_pars_fragment>",
        "#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>",
      )
      .replace(
        "#include <lights_fragment_begin>",
        `#include <lights_fragment_begin>
        #if NUM_DIR_LIGHTS > 0
          // The solar light casts shadows and is first in the directional light array.
          DirectionalLight polarisRockSun = directionalLights[0];
          vec3 polarisRockSunLight = polarisRockSun.color * getShadowMask();
          float polarisRockWrap = clamp((dot(geometryNormal, polarisRockSun.direction) + 0.65) / 1.65, 0.0, 1.0);
          float polarisRockRim = pow(1.0 - clamp(dot(geometryNormal, geometryViewDir), 0.0, 1.0), 2.1);
          float polarisRockForward = 0.30 + 0.70 * pow(max(-dot(geometryViewDir, polarisRockSun.direction), 0.0), 1.5);
          vec3 polarisIceAlbedo = mix(diffuseColor.rgb, vec3(0.96, 0.91, 0.80), 0.18);
          reflectedLight.directDiffuse += polarisIceAlbedo * polarisRockSunLight * (
            0.10 * polarisRockWrap + 0.16 * polarisRockRim * polarisRockForward
          );

          vec3 polarisRockHalfRaw = polarisRockSun.direction + geometryViewDir;
          float polarisRockHalfLen = length(polarisRockHalfRaw);
          vec3 polarisRockHalfDir = polarisRockHalfLen > 0.001
            ? polarisRockHalfRaw / polarisRockHalfLen
            : geometryNormal;
          float polarisRockSurfaceSpec = pow(max(dot(geometryNormal, polarisRockHalfDir), 0.0), 36.0);
          float polarisFacetAlign = abs(dot(normalize(vPolarisRockFacetView), polarisRockHalfDir));
          float polarisRockMagnitude = vPolarisRockSeed.x * vPolarisRockSeed.x;
          float polarisRockShimmer = pow(polarisFacetAlign, 32.0) * (0.16 + 0.26 * vPolarisRockSeed.x);
          float polarisRockSparkle = pow(polarisFacetAlign, 140.0) * (2.0 + 4.4 * polarisRockMagnitude);
          vec3 polarisRockGlintTint = mix(vec3(1.0, 0.95, 0.84), vec3(0.90, 0.96, 1.0), vPolarisRockSeed.y);
          reflectedLight.directSpecular += polarisRockGlintTint * polarisRockSunLight * (
            0.32 * polarisRockSurfaceSpec + polarisRockShimmer + polarisRockSparkle
          );
        #endif`,
      );
  };
  mat.needsUpdate = true;
}

/**
 * Updates `uSunDir` uniforms across a model tree so terminator lighting and atmosphere stay in sync.
 */
export function updateModelSunDirection(root: THREE.Object3D, sunDir: THREE.Vector3): void {
  const normalized = sunDir.clone().normalize();
  root.traverse((obj) => {
    const material = (obj as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    const list = Array.isArray(material) ? material : [material];
    for (const mat of list) {
      const uniformRef = mat.userData.sunDirUniform as { value?: THREE.Vector3 } | undefined;
      if (uniformRef?.value instanceof THREE.Vector3) {
        uniformRef.value.copy(normalized);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        const shaderUniform = mat.uniforms.uSunDir as { value?: THREE.Vector3 } | undefined;
        if (shaderUniform?.value instanceof THREE.Vector3) {
          shaderUniform.value.copy(normalized);
        }
      }
    }
  });
}

/**
 * Creates a GLTFLoader with Meshopt geometry decoding for the observatory models.
 */
export function createObservatoryGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}

function createEarthAtmosphereMaterial(): THREE.ShaderMaterial {
  const mat = new THREE.ShaderMaterial({
    vertexShader: EARTH_ATMOS_VERTEX_SHADER,
    fragmentShader: EARTH_ATMOS_FRAGMENT_SHADER,
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uOpacity: { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
  });
  mat.userData.baseOpacity = 1;
  mat.userData.baseTransparent = true;
  return mat;
}

/**
 * Applies shared texture anisotropy, shadows, and optional Polaris shader/material overrides.
 */
export function polishLoadedModel(
  rawRoot: THREE.Object3D,
  kind: WebglSceneKind,
  starTexture: THREE.Texture | null,
  anisotropy: number,
): void {
  const configureTextureSampling = (tex: THREE.Texture | null | undefined) => {
    if (!tex) return;
    tex.anisotropy = anisotropy;
  };

  const applyMaterialTuning = (mat: THREE.Material) => {
    if (mat instanceof THREE.MeshStandardMaterial) {
      configureTextureSampling(mat.map);
      configureTextureSampling(mat.bumpMap);
      configureTextureSampling(mat.emissiveMap);
      configureTextureSampling(mat.roughnessMap);
      configureTextureSampling(mat.alphaMap);
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        configureTextureSampling(mat.specularColorMap);
      }

      if (kind === "earth") {
        if (mat.name === "Planet") {
          applyEarthNightTerminatorShader(mat, SUN_DIRECTION);
        } else if (mat.name === "phong1") {
          mat.side = THREE.FrontSide;
          mat.metalness = 0.08;
          mat.roughness = 0.58;
          mat.emissiveIntensity = 1.0;
          applyEarthNightTerminatorShader(mat, SUN_DIRECTION);
        } else if (mat.name === "lambert6") {
          mat.side = THREE.FrontSide;
          mat.transparent = true;
          mat.depthWrite = false;
          mat.metalness = 0;
          mat.roughness = 0.9;
          mat.opacity = 0.95;
          if (mat.userData.alphaFromLuminance === true && mat.map && !mat.alphaMap) {
            const alphaTex = mat.map.clone();
            alphaTex.colorSpace = THREE.NoColorSpace;
            alphaTex.anisotropy = anisotropy;
            alphaTex.needsUpdate = true;
            mat.alphaMap = alphaTex;
            mat.needsUpdate = true;
          }
        }
      } else if (kind === "planetaria") {
        const isMoon = mat.name === "Mimas" || mat.name === "Enceladus";
        if (mat.name === "saturn1_A" || isMoon) {
          mat.side = THREE.FrontSide;
          // Use the surface texture for a faint reflected-light fill.
          mat.emissiveMap = mat.map;
          mat.emissive.copy(mat.color);
          mat.emissiveIntensity = isMoon ? 0.085 : 0.065;
        } else if (mat.name === "saturn2_B") {
          mat.side = THREE.DoubleSide;
          mat.transparent = true;
          mat.depthWrite = false;
          mat.onBeforeCompile = (shader) => {
            shader.fragmentShader = shader.fragmentShader
              .replace(
                "#include <shadowmap_pars_fragment>",
                "#include <shadowmap_pars_fragment>\n#include <shadowmask_pars_fragment>",
              )
              .replace(
                "#include <lights_fragment_begin>",
                `#include <lights_fragment_begin>
                 #if NUM_DIR_LIGHTS > 0
                   // The solar light casts shadows and is first in the directional light array.
                   DirectionalLight polarisRingSun = directionalLights[0];
                   float incidence = max(-dot(geometryNormal, polarisRingSun.direction), 0.0);
                   float forwardScatter = 0.28 + 0.5 * pow(max(
                     -dot(geometryViewDir, polarisRingSun.direction), 0.0), 2.0);
                   vec3 polarisRingBacklight = polarisRingSun.color * getShadowMask();
                   reflectedLight.directDiffuse += diffuseColor.rgb * polarisRingBacklight
                     * incidence * forwardScatter;
                 #endif`,
              );
          };
        } else if (mat.name === "saturn2_A") {
          applySaturnRingRockGlintShader(mat);
        }
      } else if (kind === "black-hole") {
        if (mat.name === "ring") {
          mat.side = THREE.DoubleSide;
          mat.transparent = true;
          mat.depthWrite = false;
          if (mat.map) {
            mat.bumpMap = mat.map;
            mat.bumpScale = 0.06;
          }
          if (!mat.roughnessMap) {
            mat.metalness = 0;
            mat.roughness = 0.72;
            mat.color.setRGB(0.76, 0.58, 0.34);
          }
        } else if (mat.name === "ring2") {
          mat.side = THREE.FrontSide;
          mat.transparent = true;
          mat.depthWrite = false;
          if (mat.map) {
            mat.bumpMap =
              mat instanceof THREE.MeshPhysicalMaterial && mat.specularColorMap
                ? mat.specularColorMap
                : mat.map;
            mat.bumpScale = 0.08;
          } else {
            mat.opacity = 0.28;
            mat.metalness = 0.05;
            mat.roughness = 0.74;
            mat.color.setRGB(0.62, 0.44, 0.22);
          }
        } else if (mat.name === "black_hole_blackoutside") {
          // The outer lensing shells are modeled with inward-facing winding so FrontSide
          // culls the front lid and leaves the concave gravitational lensing arch visible.
          mat.side = THREE.FrontSide;
          mat.metalness = 0;
          if (!mat.roughnessMap) {
            mat.roughness = 0.85;
          }
        } else if (mat.name === "black_hole_center") {
          mat.side = THREE.FrontSide;
          mat.color.setRGB(0, 0, 0);
          mat.roughness = 1.0;
          mat.metalness = 1;
          mat.envMapIntensity = 0;
          mat.transparent = false;
          mat.opacity = 1;
          mat.depthWrite = true;
        } else if (mat.name === "black_hole_light1") {
          mat.side = THREE.FrontSide;
          mat.color.setRGB(1.0, 0.92, 0.78);
          mat.emissive.setRGB(1.0, 0.86, 0.62);
          mat.emissiveIntensity = 1.85;
        } else if (mat.name === "black_hole_light2") {
          mat.side = THREE.FrontSide;
          mat.color.setRGB(0.92, 0.72, 0.46);
          mat.emissive.setRGB(1.0, 0.76, 0.44);
          mat.emissiveIntensity = 1.15;
        } else if (mat.name === "black_hole_light3") {
          mat.side = THREE.FrontSide;
          mat.color.setRGB(0.95, 0.56, 0.18);
          mat.emissive.setRGB(0.95, 0.48, 0.12);
          mat.emissiveIntensity = 0.55;
        }
      }
    }

    mat.userData.baseOpacity = mat.opacity;
    mat.userData.baseTransparent = mat.transparent;
  };

  rawRoot.traverse((child) => {
    if (kind === "galaxias" && child instanceof THREE.Points) {
      const oldMaterial = child.material;
      const hasVertexColors = Boolean(child.geometry.getAttribute("color"));
      const pointsMaterial = new THREE.PointsMaterial({
        size: 0.075,
        map: starTexture ?? undefined,
        vertexColors: hasVertexColors,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        sizeAttenuation: true,
      });
      if (!Array.isArray(oldMaterial)) {
        oldMaterial.dispose();
      }
      child.material = pointsMaterial;
      pointsMaterial.userData.baseOpacity = 0.85;
      pointsMaterial.userData.baseTransparent = true;
      return;
    }

    if (child instanceof THREE.InstancedMesh) {
      child.frustumCulled = false;
      child.receiveShadow = true;
      child.castShadow = false;
      if (!Array.isArray(child.material) && child.material instanceof THREE.MeshStandardMaterial) {
        child.material.vertexColors = false;
      }
      if (kind === "planetaria" || kind === "black-hole") {
        child.renderOrder = 2;
      }
    } else if (child instanceof THREE.Mesh) {
      const singleMat: THREE.Material | null = !Array.isArray(child.material)
        ? child.material
        : null;
      if (kind === "earth" && singleMat?.name === "lambert7") {
        disposeMaterialResources(singleMat);
        child.material = createEarthAtmosphereMaterial();
        child.renderOrder = 3;
        return;
      }

      if (kind === "earth") {
        // Sketchfab's additive cloud and atmosphere modes are not encoded in glTF.
        if (
          singleMat &&
          ["Planet.001", "Atmosphere_Inner_Glow.007", "Atmosphere.002"].includes(singleMat.name)
        ) {
          singleMat.blending = THREE.AdditiveBlending;
          singleMat.transparent = true;
          singleMat.depthWrite = false;
          if (singleMat.name === "Planet.001") {
            child.renderOrder = 2;
          } else if (singleMat.name === "Atmosphere_Inner_Glow.007") {
            child.renderOrder = 3;
          } else {
            child.renderOrder = 4;
            // Fade the outer shell to space at grazing angles, including during scene fades.
            singleMat.onBeforeCompile = (shader) => {
              shader.fragmentShader = shader.fragmentShader.replace(
                "#include <opaque_fragment>",
                `float viewCosine = abs(dot(normal, normalize(vViewPosition)));
                 diffuseColor.a *= smoothstep(0.0, 0.28, viewCosine);
                 #include <opaque_fragment>`,
              );
            };
            singleMat.alphaTest = 0;
            singleMat.opacity = 0.715;
          }
        } else if (singleMat?.name === "phong1") {
          child.castShadow = true;
          child.receiveShadow = true;
          child.renderOrder = 1;
        } else if (singleMat?.name === "lambert6") {
          child.receiveShadow = true;
          child.renderOrder = 2;
        }
      } else if (kind === "planetaria") {
        if (singleMat?.name === "saturn1_A") {
          child.castShadow = true;
          child.receiveShadow = true;
          child.renderOrder = 1;
        } else if (singleMat?.name === "saturn2_B") {
          child.castShadow = false;
          child.receiveShadow = true;
          child.renderOrder = 2;
        } else if (singleMat?.name === "saturn2_A") {
          child.castShadow = false;
          child.receiveShadow = true;
          child.renderOrder = 2;
        } else if (singleMat?.name === "Mimas" || singleMat?.name === "Enceladus") {
          child.castShadow = true;
          child.receiveShadow = true;
        }
      } else if (kind === "black-hole") {
        if (
          singleMat?.name === "black_hole_distortion" ||
          singleMat?.name === "Planet" ||
          child.name === "Planet_Planet_0"
        ) {
          child.visible = false;
        } else if (singleMat?.name === "black_hole_center") {
          child.renderOrder = 1;
        } else if (singleMat?.name === "ring" || singleMat?.name === "ring2") {
          child.renderOrder = 2;
        }
      }
    }

    const material = (child as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    if (Array.isArray(material)) {
      for (const item of material) {
        applyMaterialTuning(item);
      }
    } else {
      applyMaterialTuning(material);
    }
  });
}

export function applyBodyDragRotation(
  body: "earth" | "planetaria" | "black-hole",
  orientation: THREE.Quaternion,
  yaw: THREE.Quaternion,
  pitch: THREE.Quaternion,
): void {
  if (body === "earth" || body === "planetaria" || body === "black-hole") {
    // Local yaw preserves the tilted polar/natural axis used by the ambient spin.
    orientation.multiply(yaw).normalize();
    return;
  }
  orientation.premultiply(yaw).premultiply(pitch).normalize();
}

function findObjectByNames(
  root: THREE.Object3D,
  names: readonly string[],
): THREE.Object3D | undefined {
  for (const name of names) {
    const hit = root.getObjectByName(name);
    if (hit) return hit;
  }
  return undefined;
}

/**
 * Centers and scales a loaded GLTF scene uniformly into Polaris's canonical observatory units,
 * keeping `spinTarget` centered directly on the physical celestial body core.
 */
export function buildNormalizedModelGroup(
  rawRoot: THREE.Object3D,
  kind: WebglSceneKind,
  starTexture: THREE.Texture | null,
  anisotropy: number,
): LoadedSceneEntry {
  polishLoadedModel(rawRoot, kind, starTexture, anisotropy);

  rawRoot.updateMatrixWorld(true);
  let scaleAnchor: THREE.Object3D = rawRoot;
  let pivotAnchor: THREE.Object3D = rawRoot;

  let ringPlane: THREE.Object3D | undefined;

  if (kind === "earth") {
    scaleAnchor = rawRoot.getObjectByName("EarthSurface") ?? rawRoot;
    pivotAnchor = scaleAnchor;
  } else if (kind === "planetaria") {
    ringPlane = findObjectByNames(rawRoot, ["Saturn2_B_saturn2_B_0", "Saturn2_B"]);
    scaleAnchor = ringPlane ?? rawRoot.getObjectByName("Saturn1_A") ?? rawRoot;
    pivotAnchor = findObjectByNames(rawRoot, ["Saturn1_A", "0"]) ?? scaleAnchor;
  } else if (kind === "black-hole") {
    ringPlane = findObjectByNames(rawRoot, [
      "black_hole_ring_ring_0",
      "black hole_ring_ring_0",
      "black_hole_ring",
      "black hole_ring",
    ]);
    scaleAnchor = ringPlane ?? rawRoot;
    pivotAnchor =
      findObjectByNames(rawRoot, [
        "black_hole_black_hole_center_0",
        "black hole_black hole center_0",
        "black_hole_center_0",
        "black hole_center_0",
      ]) ?? scaleAnchor;
  }

  const sizeBox = new THREE.Box3().setFromObject(scaleAnchor);
  const size = sizeBox.getSize(new THREE.Vector3());
  const maxExtent = Math.max(size.x, size.y, size.z);
  const scale = computeNormalizedModelScale(maxExtent, TARGET_RADII[kind] ?? 4.8);

  const pivotBox = new THREE.Box3().setFromObject(pivotAnchor);
  const center = pivotBox.getCenter(new THREE.Vector3());

  rawRoot.position.sub(center);

  const scaledHolder = new THREE.Group();
  scaledHolder.add(rawRoot);
  scaledHolder.scale.setScalar(scale);
  if (ringPlane) {
    // The exported ring is in its local XY plane. Align its normal with the spin axis.
    const ringRotation = ringPlane.getWorldQuaternion(new THREE.Quaternion());
    const ringNormal = new THREE.Vector3(0, 0, 1).applyQuaternion(ringRotation).normalize();
    scaledHolder.quaternion.setFromUnitVectors(ringNormal, new THREE.Vector3(0, 1, 0));
  }

  const spinTarget = new THREE.Group();
  spinTarget.add(scaledHolder);

  const pivot = new THREE.Group();
  pivot.add(spinTarget);
  pivot.visible = false;

  const clouds = kind === "earth" ? rawRoot.getObjectByName("cloud_7") : undefined;
  return {
    pivot,
    spinTarget,
    // The shell inherits the globe's spin. Add local drift around its own polar axis.
    advanceCloudRotation: clouds
      ? (elapsedSeconds) => {
          clouds.rotateY(0.03 * elapsedSeconds);
        }
      : undefined,
  };
}

/**
 * Counts rendered triangles, GPU instances, and mesh nodes in a loaded Three.js object tree.
 */
export function computeModelStats(root: THREE.Object3D): ModelGeometryStats {
  let triangles = 0;
  let instances = 0;
  let meshCount = 0;

  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      meshCount++;
      const index = obj.geometry.getIndex();
      const pos = obj.geometry.getAttribute("position");
      const baseTris = index ? Math.round(index.count / 3) : pos ? Math.round(pos.count / 3) : 0;
      triangles += baseTris * obj.count;
      instances += obj.count;
    } else if (obj instanceof THREE.Mesh) {
      meshCount++;
      const index = obj.geometry.getIndex();
      const pos = obj.geometry.getAttribute("position");
      triangles += index ? Math.round(index.count / 3) : pos ? Math.round(pos.count / 3) : 0;
    } else if (obj instanceof THREE.Points) {
      meshCount++;
    }
  });

  return { triangles, instances, meshCount };
}

/**
 * Updates visibility and opacity across all standard and custom shader materials in a group.
 */
export function setGroupOpacity(root: THREE.Object3D, alpha: number): void {
  const clamped = Math.max(0, Math.min(1, alpha));
  root.visible = clamped > 0.005;
  if (!root.visible) return;

  root.traverse((obj) => {
    const material = (obj as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    const list = Array.isArray(material) ? material : [material];
    for (const mat of list) {
      const baseOpacity =
        typeof mat.userData.baseOpacity === "number" ? mat.userData.baseOpacity : 1;
      const baseTransparent = Boolean(mat.userData.baseTransparent);
      if (mat instanceof THREE.ShaderMaterial && mat.uniforms.uOpacity) {
        mat.uniforms.uOpacity.value = baseOpacity * clamped;
        continue;
      }
      mat.opacity = baseOpacity * clamped;
      const nextTransparent = baseTransparent || clamped < 0.995;
      if (mat.transparent !== nextTransparent) {
        mat.transparent = nextTransparent;
        mat.needsUpdate = true;
      }
    }
  });
}

/**
 * Disposes textures and GPU state owned by a Three.js material.
 */
export function disposeMaterialResources(material: THREE.Material): void {
  const record = material as unknown as Record<string, unknown>;
  const textures = new Set<THREE.Texture>();
  for (const key of [
    "map",
    "bumpMap",
    "emissiveMap",
    "normalMap",
    "roughnessMap",
    "metalnessMap",
    "aoMap",
    "alphaMap",
    "specularMap",
    "specularIntensityMap",
    "specularColorMap",
  ]) {
    const tex = record[key];
    if (tex instanceof THREE.Texture) {
      textures.add(tex);
    }
  }
  for (const texture of textures) texture.dispose();
  material.dispose();
}

/**
 * Disposes geometries, materials, textures, and InstancedMesh GPU buffers across a scene subtree.
 */
export function disposeObjectTree(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.InstancedMesh) {
      obj.dispose();
    }
    const geometry = (obj as { geometry?: THREE.BufferGeometry }).geometry;
    geometry?.dispose();
    const material = (obj as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    if (Array.isArray(material)) {
      for (const item of material) {
        disposeMaterialResources(item);
      }
    } else {
      disposeMaterialResources(material);
    }
  });
}

/**
 * Places a PerspectiveCamera on the specified orbital coordinates around `(0, panY, 0)`.
 */
export function positionOrbitalCamera(
  camera: THREE.PerspectiveCamera,
  pose: OrbitalCameraState,
): void {
  const cosPitch = Math.cos(pose.pitch);
  camera.position.set(
    pose.dist * cosPitch * Math.sin(pose.yaw),
    pose.panY + pose.dist * Math.sin(pose.pitch),
    pose.dist * cosPitch * Math.cos(pose.yaw),
  );
  camera.lookAt(0, pose.panY, 0);
}

const GARGANTUA_VERTEX_SHADER = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const GARGANTUA_FRAGMENT_SHADER = `
  precision highp float;

  uniform float uOpacity;
  uniform float uTime;
  uniform vec3 uCameraPos;
  uniform mat4 uInvProjection;
  uniform mat4 uCameraWorldMatrix;
  uniform vec3 uBlackHolePos;
  uniform float uBlackHoleScale;
  uniform mat3 uInvSpinMatrix;
  uniform float uMaxSteps;

  varying vec2 vUv;

  float bhHash(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  float bhNoise(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = bhHash(i + vec3(0.0, 0.0, 0.0));
    float n100 = bhHash(i + vec3(1.0, 0.0, 0.0));
    float n010 = bhHash(i + vec3(0.0, 1.0, 0.0));
    float n110 = bhHash(i + vec3(1.0, 1.0, 0.0));
    float n001 = bhHash(i + vec3(0.0, 0.0, 1.0));
    float n101 = bhHash(i + vec3(1.0, 0.0, 1.0));
    float n011 = bhHash(i + vec3(0.0, 1.0, 1.0));
    float n111 = bhHash(i + vec3(1.0, 1.0, 1.0));

    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float bhFbm(vec3 p) {
    float sum = 0.0;
    float amp = 0.52;
    for (int i = 0; i < 4; i++) {
      sum += amp * bhNoise(p);
      p = p * 2.07 + vec3(13.1, 7.7, 5.3);
      amp *= 0.5;
    }
    return sum;
  }

  vec3 schwarzschildAccel(vec3 p, float h2) {
    float r = length(p);
    float r2 = r * r;
    float r5 = max(r2 * r2 * r, 0.001);
    return (-1.5 * h2 / r5) * p;
  }

  vec4 shadeAccretionDisk(vec3 hitP, vec3 viewDir, float crossIndex) {
    float r = length(hitP.xz);
    float innerEdge = smoothstep(1.92, 2.28, r);
    float outerEdge = 1.0 - smoothstep(7.8, 10.8, r);
    float radialMask = innerEdge * outerEdge;
    if (radialMask <= 0.002) {
      return vec4(0.0);
    }

    float phi = atan(hitP.z, hitP.x);
    float omega = 0.28 / pow(max(r, 1.0), 0.62);
    float swirlAngle = phi + log(r) * 3.8 - uTime * omega;

    // Seamless periodic azimuth coordinates avoid any seam at phi = +-PI.
    vec3 noiseCoord = vec3(cos(swirlAngle) * 1.95, sin(swirlAngle) * 1.95, r * 1.65);
    float broadTurb = bhFbm(noiseCoord);
    float fineAngle = swirlAngle * 2.0 + broadTurb * 1.25;
    float fineFilaments = bhFbm(vec3(cos(fineAngle) * 3.4, sin(fineAngle) * 3.4, r * 4.4));

    // Crisp concentric plasma lanes matching Gargantua's luminous bands and thin foreground streaks.
    float ringWave1 = 0.5 + 0.5 * sin(r * 15.5 + broadTurb * 3.2);
    float ringWave2 = 0.5 + 0.5 * sin(r * 32.0 + fineFilaments * 3.8 + 1.1);
    float fineStreaks = pow(ringWave1, 1.55) * 0.56 + pow(ringWave2, 2.25) * 0.44;
    float filamentDetail = mix(0.38, 1.22, smoothstep(0.22, 0.84, fineFilaments));
    float density = radialMask * (0.24 + 0.76 * fineStreaks) * filamentDetail;

    // Relativistic Doppler beaming: subtle directional brightness asymmetry along disk rotation.
    vec3 velDir = normalize(vec3(-hitP.z, 0.0, hitP.x));
    float doppler = clamp(dot(velDir, -viewDir), -1.0, 1.0);
    float dopplerBoost = 1.0 + 0.22 * doppler;

    float heatT = clamp((r - 1.95) / 8.2, 0.0, 1.0);
    vec3 whiteHot = vec3(1.0, 0.96, 0.86);
    vec3 solarGold = vec3(1.0, 0.72, 0.24);
    vec3 deepAmber = vec3(0.76, 0.34, 0.10);
    vec3 rimIceBlue = vec3(0.52, 0.78, 1.0);

    vec3 baseCol = mix(whiteHot, solarGold, smoothstep(0.0, 0.36, heatT));
    baseCol = mix(baseCol, deepAmber, smoothstep(0.34, 0.92, heatT));
    baseCol = mix(baseCol, whiteHot, smoothstep(0.74, 0.98, fineStreaks) * 0.45);

    // Subtle cool blue chromatic dispersion along the outer lensed arch and outer disk edge.
    float outerRim = smoothstep(7.0, 10.0, r) * (1.0 - smoothstep(10.0, 10.8, r));
    float lensedRim = crossIndex >= 0.5 ? smoothstep(5.4, 9.6, r) : 0.0;
    float blueMix = clamp(outerRim * 0.78 + lensedRim * 0.52, 0.0, 0.82);
    baseCol = mix(baseCol, rimIceBlue, blueMix);

    // Subtle sparkling golden dust flecks in the outer apron.
    float dustGate = smoothstep(4.6, 6.8, r) * (1.0 - smoothstep(9.2, 10.7, r));
    float dustCell = bhNoise(vec3(cos(swirlAngle) * 16.0, sin(swirlAngle) * 16.0, r * 14.0));
    float dustSpark = smoothstep(0.83, 0.96, dustCell) * dustGate;
    baseCol += vec3(1.0, 0.84, 0.52) * (dustSpark * 0.45);

    float coreGlow = 1.38 * exp(-(r - 1.98) * 0.70) + 0.32 * (1.0 - heatT);
    float lensedArchBoost = crossIndex >= 0.5 ? 1.16 : 1.0;
    vec3 emission = baseCol * (0.28 + coreGlow) * dopplerBoost * lensedArchBoost;

    float localAlpha = clamp(density * (0.64 + 0.45 * exp(-(r - 2.0) * 0.55)), 0.0, 0.92);
    return vec4(emission, localAlpha);
  }

  void main() {
    if (uOpacity <= 0.004) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec2 ndc = vUv * 2.0 - 1.0;
    vec4 viewPos = uInvProjection * vec4(ndc, -1.0, 1.0);
    viewPos /= max(viewPos.w, 0.0001);
    vec3 worldDir = normalize((uCameraWorldMatrix * vec4(viewPos.xyz, 0.0)).xyz);
    if (worldDir.z >= -0.001) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float tPlane = (uBlackHolePos.z - uCameraPos.z) / worldDir.z;
    if (tPlane <= 0.0) {
      gl_FragColor = vec4(0.0);
      return;
    }

    vec3 planeHit = uCameraPos + worldDir * tPlane;
    vec2 relWorld = planeHit.xy - uBlackHolePos.xy;
    float worldToShader = 4.25 / max(uBlackHoleScale, 0.01);
    vec2 pPlane = relWorld * worldToShader;
    if (length(pPlane) > 14.0) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float dObs = 22.0;
    vec3 camRayOrigin = vec3(0.0, 0.0, dObs);
    vec3 camRayDir = normalize(vec3(pPlane, -dObs));

    vec3 p = uInvSpinMatrix * camRayOrigin;
    vec3 dir = normalize(uInvSpinMatrix * camRayDir);

    float bDot = dot(p, dir);
    float rBound = 12.5;
    float disc = bDot * bDot - (dot(p, p) - rBound * rBound);
    if (disc <= 0.0) {
      gl_FragColor = vec4(0.0);
      return;
    }

    float tEnter = max(0.0, -bDot - sqrt(disc));
    p += dir * tEnter;

    vec3 hVec = cross(p, dir);
    float h2 = dot(hVec, hVec);

    vec3 accum = vec3(0.0);
    float transmittance = 1.0;
    float captured = 0.0;
    float minR = 999.0;
    float crossCount = 0.0;
    float stepScale = uMaxSteps < 80.0 ? 0.145 : 0.105;

    for (int i = 0; i < 96; i++) {
      if (float(i) >= uMaxSteps) break;

      float r = length(p);
      minR = min(minR, r);
      if (r > 13.5) break;

      float vLen = max(length(dir), 0.1);
      float spatialStep = clamp(r * stepScale, 0.045, 0.85);
      float step = spatialStep / vLen;
      vec3 prevP = p;

      vec3 a1 = schwarzschildAccel(p, h2);
      vec3 midP = p + dir * (0.5 * step);
      vec3 midDir = dir + a1 * (0.5 * step);
      vec3 a2 = schwarzschildAccel(midP, h2);

      p += midDir * step;
      dir += a2 * step;

      if (prevP.y * p.y <= 0.0) {
        float denom = max(abs(prevP.y) + abs(p.y), 0.0001);
        float frac = clamp(abs(prevP.y) / denom, 0.0, 1.0);
        vec3 hitP = mix(prevP, p, frac);
        vec4 sampleDisk = shadeAccretionDisk(hitP, normalize(dir), crossCount);
        if (sampleDisk.a > 0.001) {
          accum += transmittance * sampleDisk.rgb * sampleDisk.a;
          transmittance *= (1.0 - sampleDisk.a * 0.82);
        }
        crossCount += 1.0;
      }

      float rAfter = length(p);
      minR = min(minR, rAfter);
      if (rAfter <= 1.05 || (rAfter < 1.48 && dot(p, dir) < 0.0)) {
        captured = 1.0;
        break;
      }
      if (transmittance <= 0.01) break;
    }

    if (captured < 0.5) {
      // Thin relativistic Einstein photon ring right outside the photon sphere (r = 1.50).
      float photonHalo = exp(-pow(max(minR - 1.50, 0.0) / 0.12, 2.0));
      float outerBlueEdge = exp(-pow(max(minR - 1.72, 0.0) / 0.20, 2.0)) * (1.0 - photonHalo * 0.65);
      vec3 ringCol = vec3(1.0, 0.93, 0.78) * (photonHalo * 1.15) + vec3(0.50, 0.76, 1.0) * (outerBlueEdge * 0.42);
      accum += transmittance * ringCol;
    }

    float peak = max(accum.r, max(accum.g, accum.b));
    float alpha = captured > 0.5 ? 1.0 : clamp(max(1.0 - transmittance, peak * 0.85), 0.0, 1.0);
    gl_FragColor = vec4(accum * uOpacity, alpha * uOpacity);
  }
`;

/**
 * Creates a procedural Gargantua Schwarzschild gravitational-lensing black hole stage entry
 * whose local `+Y` axis tracks `spinTarget.quaternion` for locked axial spin and drag.
 */
export function createGargantuaBlackHoleEntry(quality: SceneQuality = "high"): LoadedSceneEntry {
  const material = new THREE.ShaderMaterial({
    vertexShader: GARGANTUA_VERTEX_SHADER,
    fragmentShader: GARGANTUA_FRAGMENT_SHADER,
    uniforms: {
      uOpacity: { value: 1 },
      uTime: { value: 0 },
      uCameraPos: { value: new THREE.Vector3() },
      uInvProjection: { value: new THREE.Matrix4() },
      uCameraWorldMatrix: { value: new THREE.Matrix4() },
      uBlackHolePos: { value: new THREE.Vector3() },
      uBlackHoleScale: { value: 1 },
      uInvSpinMatrix: { value: new THREE.Matrix3() },
      uMaxSteps: { value: quality === "mobile" ? 64 : 96 },
    },
    transparent: true,
    depthTest: false,
    depthWrite: false,
    premultipliedAlpha: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
  });
  material.userData.baseOpacity = 1;
  material.userData.baseTransparent = true;

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  quad.renderOrder = 5;

  const spinTarget = new THREE.Group();
  spinTarget.add(quad);

  const pivot = new THREE.Group();
  pivot.add(spinTarget);
  pivot.visible = false;

  const scratchInvQuat = new THREE.Quaternion();
  const scratchSpinMat4 = new THREE.Matrix4();

  return {
    pivot,
    spinTarget,
    updateShaderUniforms: (camera, elapsedSeconds) => {
      material.uniforms.uTime!.value = elapsedSeconds;
      (material.uniforms.uCameraPos!.value as THREE.Vector3).copy(camera.position);
      (material.uniforms.uInvProjection!.value as THREE.Matrix4).copy(
        camera.projectionMatrixInverse,
      );
      (material.uniforms.uCameraWorldMatrix!.value as THREE.Matrix4).copy(camera.matrixWorld);
      (material.uniforms.uBlackHolePos!.value as THREE.Vector3).copy(pivot.position);
      material.uniforms.uBlackHoleScale!.value = pivot.scale.x;

      scratchInvQuat.copy(spinTarget.quaternion).invert();
      scratchSpinMat4.makeRotationFromQuaternion(scratchInvQuat);
      (material.uniforms.uInvSpinMatrix!.value as THREE.Matrix3).setFromMatrix4(scratchSpinMat4);
    },
  };
}
