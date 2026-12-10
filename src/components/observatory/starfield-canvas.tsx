"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import {
  type LoadedSceneEntry,
  OBSERVATORY_ENV_INTENSITY,
  TARGET_RADII,
  applyBodyDragRotation,
  buildNormalizedModelGroup,
  computeBlackHolePostProcessMix,
  computeEarthPostProcessMix,
  createEarthGradeShader,
  configureObservatoryRenderer,
  createBlackHoleGradeShader,
  createObservatoryGltfLoader,
  createObservatoryLights,
  createSpaceEnvironmentTexture,
  createStarSpriteTexture,
  createSunGlowSpriteTexture,
  disposeObjectTree,
  setGroupOpacity,
  updateModelSunDirection,
  updateObservatorySunLight,
} from "@/lib/observatory/three-stage";
import {
  PARTICLE_STRIDE_FLOATS,
  type ResponsiveStageLayout,
  type SceneQuality,
  WARP_STRIDE_FLOATS,
  WARP_TUNNEL_DEPTH,
  type WebglSceneKind,
  computeIntroJourneyState,
  computeResponsiveStageLayout,
  computeScrollJourneyState,
  computeSunLightDirection,
  generateStarfieldData,
  generateWarpStreaksData,
  getEffectiveAnisotropy,
  getModelUrlForScene,
  getSceneSpinDirection,
  shouldStartLoadingScene,
} from "@/lib/observatory/webgl-scenes";

export interface StarfieldCanvasProps {
  readonly introProgress: number;
  readonly isIntroActive: boolean;
  readonly scrollProgress: number;
  readonly blackHoleRequested: boolean;
  readonly paused: boolean;
  readonly reducedMotion: boolean;
  readonly onSceneClick?: () => void;
  readonly className?: string;
}

type DraggableBodyKind = "earth" | "planetaria" | "black-hole";

export interface PolarisBodyTelemetry {
  readonly visible: boolean;
  readonly alpha: number;
  readonly screenCenter: readonly [number, number];
  readonly quaternion: readonly [number, number, number, number];
}

export interface PolarisStageTelemetry {
  readonly cameraPos: readonly [number, number, number];
  readonly sunWorldPos: readonly [number, number, number];
  readonly lightDir: readonly [number, number, number];
  readonly loadedModels: readonly WebglSceneKind[];
  readonly loadedModelUrls: Partial<Record<WebglSceneKind, string>>;
  readonly requestedModels: readonly WebglSceneKind[];
  readonly introProgress: number;
  readonly scrollProgress: number;
  readonly warpIntensity: number;
  readonly bodies: Record<DraggableBodyKind, PolarisBodyTelemetry>;
}

declare global {
  interface Window {
    __POLARIS_STAGE_STATE__?: PolarisStageTelemetry;
  }
}

const WARP_VERTEX_SHADER = `
  attribute vec3 aWarpColor;
  attribute vec3 aWarpMeta;

  uniform float uTravel;
  uniform float uWarp;
  uniform float uDepth;

  varying vec4 vWarpColor;

  void main() {
    float zLocal = mod(position.z + uTravel * aWarpMeta.x, uDepth);
    float fade = smoothstep(0.0, 12.0, zLocal) * (1.0 - smoothstep(uDepth - 10.0, uDepth, zLocal));
    float streakLen = (0.35 + 3.6 * uWarp) * aWarpMeta.x;
    float zCam = -uDepth + 3.0 + zLocal - aWarpMeta.y * streakLen;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position.xy, zCam, 1.0);
    float tailAtten = 1.0 - aWarpMeta.y;
    vWarpColor = vec4(aWarpColor, aWarpMeta.z * uWarp * fade * tailAtten * 0.72);
  }
`;

const WARP_FRAGMENT_SHADER = `
  varying vec4 vWarpColor;

  void main() {
    gl_FragColor = vWarpColor;
  }
`;

function createBackgroundStarfield(
  quality: SceneQuality,
  starTexture: THREE.Texture | null,
): THREE.Points {
  const packed = generateStarfieldData(quality);
  const count = packed.length / PARTICLE_STRIDE_FLOATS;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const src = i * PARTICLE_STRIDE_FLOATS;
    const dst = i * 3;
    const alpha = packed[src + 6] ?? 0.6;
    positions[dst] = packed[src]!;
    positions[dst + 1] = packed[src + 1]!;
    positions[dst + 2] = packed[src + 2]!;
    colors[dst] = packed[src + 3]! * alpha;
    colors[dst + 1] = packed[src + 4]! * alpha;
    colors[dst + 2] = packed[src + 5]! * alpha;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 0.34,
    map: starTexture ?? undefined,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    sizeAttenuation: true,
  });

  return new THREE.Points(geometry, material);
}

function createWarpStreaksObject(
  quality: SceneQuality,
  uniforms: {
    uTravel: { value: number };
    uWarp: { value: number };
    uDepth: { value: number };
  },
): THREE.LineSegments {
  const packed = generateWarpStreaksData(quality);
  const count = packed.length / WARP_STRIDE_FLOATS;
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const meta = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const src = i * WARP_STRIDE_FLOATS;
    const dst = i * 3;
    positions[dst] = packed[src]!;
    positions[dst + 1] = packed[src + 1]!;
    positions[dst + 2] = packed[src + 2]!;
    colors[dst] = packed[src + 3]!;
    colors[dst + 1] = packed[src + 4]!;
    colors[dst + 2] = packed[src + 5]!;
    meta[dst] = packed[src + 6]!;
    meta[dst + 1] = packed[src + 7]!;
    meta[dst + 2] = packed[src + 8]!;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aWarpColor", new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute("aWarpMeta", new THREE.BufferAttribute(meta, 3));

  const material = new THREE.ShaderMaterial({
    vertexShader: WARP_VERTEX_SHADER,
    fragmentShader: WARP_FRAGMENT_SHADER,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });

  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.visible = false;
  return lines;
}

function lerpScalar(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shared 3D WebGL stage rendering the continuous journey from Earth orbit (with distant Sun
 * and night-only city lights) through Saturn (`Planetario`) and scrollable transition into the
 * Black Hole (`Cielo profundo`), with body-only centered drag rotation and staged loading.
 */
export function StarfieldCanvas({
  introProgress,
  isIntroActive,
  scrollProgress,
  blackHoleRequested,
  paused,
  reducedMotion,
  onSceneClick,
  className = "",
}: StarfieldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onSceneClickRef = useRef(onSceneClick);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  useEffect(() => {
    onSceneClickRef.current = onSceneClick;
  }, [onSceneClick]);

  const stateRef = useRef({
    introProgress,
    isIntroActive,
    scrollProgress,
    blackHoleRequested,
    paused,
    reducedMotion,
    needsRender: true,
  });

  useEffect(() => {
    stateRef.current = {
      introProgress,
      isIntroActive,
      scrollProgress,
      blackHoleRequested,
      paused,
      reducedMotion,
      needsRender: true,
    };
  }, [introProgress, isIntroActive, scrollProgress, blackHoleRequested, paused, reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let cancelled = false;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: false,
        antialias: true,
        powerPreference: "high-performance",
      });
    } catch {
      const rafFallback = window.requestAnimationFrame(() => {
        if (!cancelled) {
          setWebglUnsupported(true);
        }
      });
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(rafFallback);
      };
    }

    const quality: SceneQuality = window.innerWidth < 768 ? "mobile" : "high";
    const anisotropy = getEffectiveAnisotropy(renderer.capabilities.getMaxAnisotropy());
    configureObservatoryRenderer(renderer);

    const scene = new THREE.Scene();
    const envRenderTarget = createSpaceEnvironmentTexture(renderer);
    scene.environment = envRenderTarget.texture;
    scene.environmentIntensity = OBSERVATORY_ENV_INTENSITY;

    const camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(0.768), 1.6, 0.1, 240);
    camera.position.set(0, 0, 4.95);
    camera.lookAt(0, 0, 0);
    scene.add(camera);

    const composerRenderTarget = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: Math.min(renderer.capabilities.maxSamples, quality === "mobile" ? 2 : 4),
    });
    const composer = new EffectComposer(renderer, composerRenderTarget);
    const renderPass = new RenderPass(scene, camera);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), 0, 0.36, 0.92);
    const outputPass = new OutputPass();
    const gradePass = new ShaderPass(createBlackHoleGradeShader());
    const earthShader = createEarthGradeShader();
    const earthGradePass = new ShaderPass(new THREE.ShaderMaterial(earthShader));
    const earthUniforms = earthShader.uniforms;
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
    composer.addPass(gradePass);
    composer.addPass(earthGradePass);

    const lights = createObservatoryLights(scene);

    const starTexture = createStarSpriteTexture();
    const starfieldPoints = createBackgroundStarfield(quality, starTexture);
    scene.add(starfieldPoints);

    const warpUniforms = {
      uTravel: { value: 0 },
      uWarp: { value: 0 },
      uDepth: { value: WARP_TUNNEL_DEPTH },
    };
    const warpLines = createWarpStreaksObject(quality, warpUniforms);
    camera.add(warpLines);

    // Distant solar anchor holding lightweight glow sprite immediately + loaded sun.glb when ready
    const sunRoot = new THREE.Group();
    const sunGlowTex = createSunGlowSpriteTexture();
    const sunSpriteMat = new THREE.SpriteMaterial({
      map: sunGlowTex ?? undefined,
      color: 0xffebc2,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sunGlowSprite = new THREE.Sprite(sunSpriteMat);
    sunGlowSprite.scale.set(4.6, 4.6, 1);
    sunRoot.add(sunGlowSprite);
    scene.add(sunRoot);

    const loader = createObservatoryGltfLoader();
    const loadedModels = new Map<WebglSceneKind, LoadedSceneEntry>();
    const loadedModelUrls: Partial<Record<WebglSceneKind, string>> = {};
    const requestedKinds = new Set<WebglSceneKind>();
    const loadingKinds = new Set<WebglSceneKind>();
    const bodyAlphas: Record<DraggableBodyKind, number> = {
      earth: 0,
      planetaria: 0,
      "black-hole": 0,
    };

    // Per-body base orientations applied to spinTarget so every body rotates in place around its center
    const userQuaternions: Record<DraggableBodyKind, THREE.Quaternion> = {
      earth: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.45, 0.1)),
      planetaria: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.28, -0.44, 0.06)),
      "black-hole": new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.44, -0.06)),
    };
    const spinAngles: Record<DraggableBodyKind, number> = {
      earth: 0,
      planetaria: 0,
      "black-hole": 0,
    };
    let sunSpinAngle = 0;

    let disposed = false;

    const loadFromUrl = (kind: WebglSceneKind, url: string) => {
      loader.load(
        url,
        (gltf) => {
          loadingKinds.delete(kind);
          if (disposed) {
            disposeObjectTree(gltf.scene);
            return;
          }
          const entry = buildNormalizedModelGroup(gltf.scene, kind, starTexture, anisotropy);
          loadedModels.set(kind, entry);
          loadedModelUrls[kind] = url;
          if (kind === "sun") {
            entry.pivot.visible = true;
            sunRoot.add(entry.pivot);
          } else {
            scene.add(entry.pivot);
          }
          stateRef.current.needsRender = true;

          if (kind === "earth") {
            ensureSceneModel("planetaria");
          }
        },
        undefined,
        () => {
          loadingKinds.delete(kind);
        },
      );
    };

    const ensureSceneModel = (kind: WebglSceneKind) => {
      if (loadedModels.has(kind) || loadingKinds.has(kind)) return;
      const modelUrl = getModelUrlForScene(kind);
      if (!modelUrl) return;

      requestedKinds.add(kind);
      loadingKinds.add(kind);
      loadFromUrl(kind, modelUrl);
    };

    // Requirement 5: load Earth + distant Sun first; Saturn preloads right after Earth arrives
    ensureSceneModel("earth");
    ensureSceneModel("sun");

    let currentLayout: ResponsiveStageLayout = computeResponsiveStageLayout(1.6);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      const maxDpr = quality === "mobile" ? 1.5 : 2;
      const nextDpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      renderer.setPixelRatio(nextDpr);
      renderer.setSize(width, height, false);
      composer.setPixelRatio(nextDpr);
      composer.setSize(width, height);
      earthUniforms.texel.value.set(1 / canvas.width, 1 / canvas.height);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      currentLayout = computeResponsiveStageLayout(camera.aspect);
      stateRef.current.needsRender = true;
    };

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : undefined;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    resize();

    const hitTestVisibleBody = (clientX: number, clientY: number): DraggableBodyKind | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      const candidates: readonly DraggableBodyKind[] = ["earth", "planetaria", "black-hole"];
      let bestKind: DraggableBodyKind | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      const proj = new THREE.Vector3();

      for (const kind of candidates) {
        const entry = loadedModels.get(kind);
        if (!entry || !entry.pivot.visible || bodyAlphas[kind] < 0.08) continue;

        proj.copy(entry.pivot.position).project(camera);
        const cx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
        const cy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
        const dz = Math.max(0.5, camera.position.z - entry.pivot.position.z);
        const worldRadius = (TARGET_RADII[kind] ?? 3.2) * entry.pivot.scale.x;
        const pxRadius = (worldRadius / (dz * tanHalfFov)) * 0.5 * rect.height * 1.15;

        const d = Math.hypot(clientX - cx, clientY - cy);
        if (d <= pxRadius && d < bestDist) {
          bestDist = d;
          bestKind = kind;
        }
      }
      return bestKind;
    };

    let activePointerId: number | null = null;
    let dragMode: "idle" | "pending-touch" | "rotating" = "idle";
    let dragBody: DraggableBodyKind | null = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let dragDistance = 0;
    const axisY = new THREE.Vector3(0, 1, 0);
    const axisX = new THREE.Vector3(1, 0, 0);
    const rotDeltaY = new THREE.Quaternion();
    const rotDeltaX = new THREE.Quaternion();

    const onPointerDown = (e: PointerEvent) => {
      const hit = hitTestVisibleBody(e.clientX, e.clientY);
      if (!hit) {
        activePointerId = null;
        dragMode = "idle";
        dragBody = null;
        return;
      }

      activePointerId = e.pointerId;
      dragBody = hit;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      dragDistance = 0;

      if (e.pointerType === "touch") {
        // Defer capturing touch until gesture vector proves horizontal drag so vertical scroll works
        dragMode = "pending-touch";
      } else {
        dragMode = "rotating";
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic events in tests may not support pointer capture
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId || !dragBody) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      dragDistance += Math.hypot(dx, dy);

      if (dragMode === "pending-touch") {
        const totalDx = e.clientX - startX;
        const totalDy = e.clientY - startY;
        if (Math.hypot(totalDx, totalDy) < 7) return;
        if (Math.abs(totalDy) > Math.abs(totalDx) * 1.05) {
          // Vertical swipe on mobile: yield immediately to page scroll without blocking
          activePointerId = null;
          dragMode = "idle";
          dragBody = null;
          return;
        }
        dragMode = "rotating";
      }

      if (dragMode === "rotating") {
        rotDeltaY.setFromAxisAngle(axisY, dx * 0.0075);
        rotDeltaX.setFromAxisAngle(axisX, dy * 0.0075);
        applyBodyDragRotation(dragBody, userQuaternions[dragBody], rotDeltaY, rotDeltaX);
        stateRef.current.needsRender = true;
      }
    };

    const finishDrag = (e: PointerEvent, allowClick: boolean) => {
      if (activePointerId !== e.pointerId) return;
      const shouldClick = allowClick && dragDistance < 6 && !stateRef.current.isIntroActive;
      activePointerId = null;
      dragMode = "idle";
      dragBody = null;
      if (shouldClick) {
        onSceneClickRef.current?.();
      }
    };

    const onPointerUp = (e: PointerEvent) => finishDrag(e, true);
    const onPointerCancel = (e: PointerEvent) => finishDrag(e, false);

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointercancel", onPointerCancel);

    let rafId = 0;
    let lastTime = performance.now();
    let appliedFovDeg = THREE.MathUtils.radToDeg(0.768);
    const sunDirVec = new THREE.Vector3();
    const activeBodyTarget = new THREE.Vector3();
    const ambientSpinQuat = new THREE.Quaternion();
    const scratchProj = new THREE.Vector3();

    const setCameraFovRad = (fovRad: number) => {
      const nextFovDeg = THREE.MathUtils.radToDeg(fovRad);
      if (Math.abs(nextFovDeg - appliedFovDeg) > 0.01) {
        camera.fov = nextFovDeg;
        camera.updateProjectionMatrix();
        appliedFovDeg = nextFovDeg;
      }
    };

    const projectScreenCenter = (
      entry: LoadedSceneEntry | undefined,
    ): readonly [number, number] => {
      if (!entry || !entry.pivot.visible) return [0, 0];
      scratchProj.copy(entry.pivot.position).project(camera);
      return [scratchProj.x, scratchProj.y];
    };

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;

      const s = stateRef.current;
      const layout = currentLayout;

      if (s.paused && !s.needsRender && dragMode !== "rotating") {
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }
      s.needsRender = false;

      if (
        shouldStartLoadingScene("planetaria", {
          introProgress: s.introProgress,
          scrollProgress: s.scrollProgress,
          earthLoaded: loadedModels.has("earth"),
          blackHoleRequested: s.blackHoleRequested,
        })
      ) {
        ensureSceneModel("planetaria");
      }

      if (
        shouldStartLoadingScene("black-hole", {
          introProgress: s.introProgress,
          scrollProgress: s.scrollProgress,
          earthLoaded: loadedModels.has("earth"),
          blackHoleRequested: s.blackHoleRequested,
        })
      ) {
        ensureSceneModel("black-hole");
      }

      const earthEntry = loadedModels.get("earth");
      if (!s.paused && !s.reducedMotion) {
        if (s.isIntroActive) earthEntry?.advanceCloudRotation?.(dt);
        spinAngles.earth += dt * 0.045;
        spinAngles.planetaria += dt * 0.07;
        spinAngles["black-hole"] += dt * 0.08;
        sunSpinAngle += dt * 0.035;
      }

      const saturnEntry = loadedModels.get("planetaria");
      const bhEntry = loadedModels.get("black-hole");
      const sunEntry = loadedModels.get("sun");

      let warpIntensity = 0;
      let sunAlpha = 1;

      if (s.isIntroActive) {
        const journey = computeIntroJourneyState(s.introProgress, s.reducedMotion);
        setCameraFovRad(journey.fovRad);
        warpIntensity = journey.warpIntensity;

        const camZ = s.reducedMotion
          ? lerpScalar(
              layout.earthStartDist,
              layout.saturnDist,
              smoothstep01(0.15, 0.85, s.introProgress),
            )
          : s.introProgress < 0.42
            ? lerpScalar(layout.earthStartDist, layout.earthPullDist, journey.earthRevealFactor)
            : lerpScalar(
                layout.earthPullDist,
                layout.saturnDist,
                smoothstep01(0.38, 0.92, s.introProgress),
              );
        camera.position.set(0, 0, camZ);
        camera.lookAt(0, 0, 0);

        warpUniforms.uTravel.value = journey.warpTravel;
        warpUniforms.uWarp.value = journey.warpIntensity;
        warpLines.visible = journey.warpIntensity > 0.005;

        const earthX = lerpScalar(
          layout.earthPos[0],
          layout.earthRevealPos[0],
          journey.earthRevealFactor,
        );
        const earthY = lerpScalar(
          layout.earthPos[1],
          layout.earthRevealPos[1],
          journey.earthRevealFactor,
        );
        const earthZ = layout.earthPos[2] + journey.earthZOffset;

        bodyAlphas.earth = journey.earthAlpha;
        bodyAlphas.planetaria = journey.saturnAlpha;
        bodyAlphas["black-hole"] = 0;

        if (earthEntry) {
          earthEntry.pivot.position.set(earthX, earthY, earthZ);
          earthEntry.pivot.scale.setScalar(layout.earthScale);
          ambientSpinQuat.setFromAxisAngle(
            axisY,
            spinAngles.earth * getSceneSpinDirection("earth"),
          );
          earthEntry.spinTarget.quaternion.copy(userQuaternions.earth).multiply(ambientSpinQuat);
          setGroupOpacity(earthEntry.pivot, journey.earthAlpha);
        }

        if (saturnEntry) {
          saturnEntry.pivot.position.set(
            layout.saturnPos[0],
            layout.saturnPos[1],
            layout.saturnPos[2] + journey.saturnZOffset,
          );
          saturnEntry.pivot.scale.setScalar(layout.saturnScale);
          ambientSpinQuat.setFromAxisAngle(
            axisY,
            spinAngles.planetaria * getSceneSpinDirection("planetaria"),
          );
          saturnEntry.spinTarget.quaternion
            .copy(userQuaternions.planetaria)
            .multiply(ambientSpinQuat);
          setGroupOpacity(saturnEntry.pivot, journey.saturnAlpha);
        }

        if (bhEntry) {
          bhEntry.pivot.visible = false;
        }

        const useSaturnLightTarget = journey.saturnAlpha > 0.35;
        if (useSaturnLightTarget) {
          activeBodyTarget.set(
            layout.saturnPos[0],
            layout.saturnPos[1],
            layout.saturnPos[2] + journey.saturnZOffset,
          );
        } else {
          activeBodyTarget.set(earthX, earthY, earthZ);
        }
      } else {
        const scroll = computeScrollJourneyState(s.scrollProgress, s.reducedMotion);
        setCameraFovRad(scroll.fovRad);
        warpIntensity = scroll.warpIntensity;
        sunAlpha = scroll.sunAlpha;

        const camZ = lerpScalar(
          layout.saturnDist,
          layout.blackHoleDist,
          smoothstep01(0.15, 0.85, s.scrollProgress),
        );
        camera.position.set(0, 0, camZ);
        camera.lookAt(0, 0, 0);

        warpUniforms.uTravel.value = scroll.warpTravel;
        warpUniforms.uWarp.value = scroll.warpIntensity;
        warpLines.visible = scroll.warpIntensity > 0.005;

        bodyAlphas.earth = 0;
        bodyAlphas.planetaria = scroll.saturnAlpha;
        bodyAlphas["black-hole"] = scroll.blackHoleAlpha;

        if (earthEntry) {
          earthEntry.pivot.visible = false;
        }

        if (saturnEntry) {
          saturnEntry.pivot.position.set(
            layout.saturnPos[0],
            layout.saturnPos[1],
            layout.saturnPos[2] + scroll.saturnZOffset,
          );
          saturnEntry.pivot.scale.setScalar(layout.saturnScale);
          ambientSpinQuat.setFromAxisAngle(
            axisY,
            spinAngles.planetaria * getSceneSpinDirection("planetaria"),
          );
          saturnEntry.spinTarget.quaternion
            .copy(userQuaternions.planetaria)
            .multiply(ambientSpinQuat);
          setGroupOpacity(saturnEntry.pivot, scroll.saturnAlpha);
        }

        if (bhEntry) {
          bhEntry.pivot.position.set(
            layout.blackHolePos[0],
            layout.blackHolePos[1],
            layout.blackHolePos[2] + scroll.blackHoleZOffset,
          );
          bhEntry.pivot.scale.setScalar(layout.blackHoleScale);
          ambientSpinQuat.setFromAxisAngle(
            axisY,
            spinAngles["black-hole"] * getSceneSpinDirection("black-hole"),
          );
          bhEntry.spinTarget.quaternion
            .copy(userQuaternions["black-hole"])
            .multiply(ambientSpinQuat);
          setGroupOpacity(bhEntry.pivot, scroll.blackHoleAlpha);
        }

        if (scroll.saturnAlpha >= 0.05) {
          activeBodyTarget.set(
            layout.saturnPos[0],
            layout.saturnPos[1],
            layout.saturnPos[2] + scroll.saturnZOffset,
          );
        } else {
          activeBodyTarget.set(
            layout.blackHolePos[0],
            layout.blackHolePos[1],
            layout.blackHolePos[2] + scroll.blackHoleZOffset,
          );
        }
      }

      // Update distant visual Sun & match key directional light to its apparent position
      sunRoot.position.set(layout.sunPos[0], layout.sunPos[1], layout.sunPos[2]);
      sunRoot.visible = sunAlpha > 0.01;
      const sunScale = lerpScalar(layout.sunScale, layout.isMobile ? 0.9 : 1.7, bodyAlphas.earth);
      sunGlowSprite.scale.set(sunScale * 8.5, sunScale * 8.5, 1);
      sunSpriteMat.opacity = 0.92 * sunAlpha;
      if (sunEntry) {
        sunEntry.pivot.scale.setScalar(sunScale);
        sunEntry.spinTarget.rotation.y = sunSpinAngle;
        setGroupOpacity(sunEntry.pivot, sunAlpha);
      }

      const dirTuple = computeSunLightDirection(
        layout.sunPos,
        [activeBodyTarget.x, activeBodyTarget.y, activeBodyTarget.z],
        bodyAlphas.earth,
      );
      sunDirVec.set(dirTuple[0], dirTuple[1], dirTuple[2]).normalize();
      updateObservatorySunLight(lights, sunDirVec, activeBodyTarget);
      if (earthEntry?.pivot.visible) {
        updateModelSunDirection(earthEntry.pivot, sunDirVec);
      }

      const bhMix = computeBlackHolePostProcessMix(bodyAlphas["black-hole"]);
      scene.environmentIntensity = bhMix.envIntensity;
      const earthMix = computeEarthPostProcessMix(bodyAlphas.earth);
      earthGradePass.enabled = Boolean(earthEntry) && bodyAlphas.earth > 0.005;
      gradePass.enabled = bhMix.gradeIntensity > 0.005;
      renderer.toneMappingExposure = earthGradePass.enabled ? earthMix.exposure : bhMix.exposure;
      lights.bhCoreLight.intensity = bhMix.coreLightIntensity;
      if (bhEntry) {
        lights.bhCoreLight.position.set(
          bhEntry.pivot.position.x + 0.25,
          bhEntry.pivot.position.y + 0.85,
          bhEntry.pivot.position.z + 0.95,
        );
      }

      if (earthGradePass.enabled || gradePass.enabled) {
        // Earth's zero-radius bloom uses the local image sample in its grading pass.
        bloomPass.enabled = gradePass.enabled;
        bloomPass.strength = bhMix.bloomStrength;
        if (earthGradePass.enabled && earthEntry) {
          const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
          earthUniforms.earthCenter.value.copy(earthEntry.pivot.position).sub(camera.position);
          earthUniforms.earthRadius.value = TARGET_RADII.earth * earthEntry.pivot.scale.x;
          earthUniforms.halfFrustum.value.set(camera.aspect * tanHalfFov, tanHalfFov);
        }
        earthUniforms.bloom.value = earthMix.bloom;
        earthUniforms.sharpen.value = earthMix.sharpen;
        earthUniforms.saturation.value = earthMix.saturation;
        (gradePass.uniforms.uIntensity as { value: number }).value = bhMix.gradeIntensity;
        composer.render();
      } else {
        renderer.render(scene, camera);
      }

      window.__POLARIS_STAGE_STATE__ = {
        cameraPos: [camera.position.x, camera.position.y, camera.position.z],
        sunWorldPos: [sunRoot.position.x, sunRoot.position.y, sunRoot.position.z],
        lightDir: [sunDirVec.x, sunDirVec.y, sunDirVec.z],
        loadedModels: [...loadedModels.keys()],
        loadedModelUrls: { ...loadedModelUrls },
        requestedModels: [...requestedKinds],
        introProgress: s.introProgress,
        scrollProgress: s.scrollProgress,
        warpIntensity,
        bodies: {
          earth: {
            visible: Boolean(earthEntry?.pivot.visible),
            alpha: bodyAlphas.earth,
            screenCenter: projectScreenCenter(earthEntry),
            quaternion: earthEntry
              ? [
                  earthEntry.spinTarget.quaternion.x,
                  earthEntry.spinTarget.quaternion.y,
                  earthEntry.spinTarget.quaternion.z,
                  earthEntry.spinTarget.quaternion.w,
                ]
              : [0, 0, 0, 1],
          },
          planetaria: {
            visible: Boolean(saturnEntry?.pivot.visible),
            alpha: bodyAlphas.planetaria,
            screenCenter: projectScreenCenter(saturnEntry),
            quaternion: saturnEntry
              ? [
                  saturnEntry.spinTarget.quaternion.x,
                  saturnEntry.spinTarget.quaternion.y,
                  saturnEntry.spinTarget.quaternion.z,
                  saturnEntry.spinTarget.quaternion.w,
                ]
              : [0, 0, 0, 1],
          },
          "black-hole": {
            visible: Boolean(bhEntry?.pivot.visible),
            alpha: bodyAlphas["black-hole"],
            screenCenter: projectScreenCenter(bhEntry),
            quaternion: bhEntry
              ? [
                  bhEntry.spinTarget.quaternion.x,
                  bhEntry.spinTarget.quaternion.y,
                  bhEntry.spinTarget.quaternion.z,
                  bhEntry.spinTarget.quaternion.w,
                ]
              : [0, 0, 0, 1],
          },
        },
      };

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);

      disposeObjectTree(starfieldPoints);
      disposeObjectTree(warpLines);
      sunSpriteMat.dispose();
      sunGlowTex?.dispose();
      for (const entry of loadedModels.values()) {
        disposeObjectTree(entry.pivot);
      }
      loadedModels.clear();
      starTexture?.dispose();
      envRenderTarget.dispose();
      earthGradePass.dispose();
      gradePass.dispose();
      outputPass.dispose();
      bloomPass.dispose();
      renderPass.dispose();
      composer.dispose();
      composerRenderTarget.dispose();
      renderer.dispose();
    };
  }, []);

  if (webglUnsupported) {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 bg-black ${className}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-label="Escena interactiva 3D del cielo y objetos astronómicos en WebGL"
      className={`block h-full w-full cursor-grab touch-pan-y select-none active:cursor-grabbing ${className}`}
    />
  );
}
