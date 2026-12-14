"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import {
  type LoadedSceneEntry,
  OBSERVATORY_ENV_INTENSITY,
  TARGET_RADII,
  computeEarthPostProcessMix,
  computeSaturnPostProcessMix,
  createEarthGradeShader,
  configureObservatoryRenderer,
  createObservatoryLights,
  createSaturnLightProbe,
  createSpaceEnvironmentTexture,
  createSolarDisc,
  createSolarLensFlareShader,
  disposeObjectTree,
  getHdrRenderTargetConfig,
  setGroupOpacity,
  updateModelSunDirection,
  updateObservatorySunLight,
  updateSolarLensFlare,
  verifyShaderProgram,
} from "@/lib/observatory/three-stage";
import {
  type ResponsiveStageLayout,
  type SceneQuality,
  type WebglSceneKind,
  computeAmbientMotionDelta,
  computeIntroJourneyState,
  computeResponsiveStageLayout,
  computeSaturnArrivalPosition,
  computeSolarAppearance,
  computeScrollJourneyState,
  computeScrollPanPositions,
  computeSunLightDirection,
  createSceneFrameBudget,
  getEffectiveAnisotropy,
  getStagePixelRatio,
  shouldStartLoadingScene,
} from "@/lib/observatory/webgl-scenes";

export interface StarfieldCanvasProps {
  readonly introProgress: number;
  readonly isIntroActive: boolean;
  readonly scrollProgress: number;
  readonly blackHoleRequested: boolean;
  readonly paused: boolean;
  readonly reducedMotion: boolean;
  readonly onEarthReadyChange?: (ready: boolean) => void;
  readonly onSaturnReadyChange?: (ready: boolean) => void;
  readonly onSceneClick?: () => void;
  readonly className?: string;
}

type StageBodyKind = "earth" | "planetaria" | "black-hole";
const bodies: readonly StageBodyKind[] = ["earth", "planetaria", "black-hole"];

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
  readonly bodies: Record<StageBodyKind, PolarisBodyTelemetry>;
}

declare global {
  interface Window {
    __POLARIS_STAGE_STATE__?: PolarisStageTelemetry;
  }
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
 * and night-only city lights) through Saturn (`Planetario`) and onward into the
 * Black Hole (`Cielo profundo`), with staged loading.
 */
export function StarfieldCanvas({
  introProgress,
  isIntroActive,
  scrollProgress,
  blackHoleRequested,
  paused,
  reducedMotion,
  onEarthReadyChange,
  onSaturnReadyChange,
  onSceneClick,
  className = "",
}: StarfieldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const onSceneClickRef = useRef(onSceneClick);
  const onEarthReadyRef = useRef(onEarthReadyChange);
  const onSaturnReadyRef = useRef(onSaturnReadyChange);
  const [webglUnsupported, setWebglUnsupported] = useState(false);
  const [gargantuaFailed, setGargantuaFailed] = useState(false);

  useEffect(() => {
    onSceneClickRef.current = onSceneClick;
    onEarthReadyRef.current = onEarthReadyChange;
    onSaturnReadyRef.current = onSaturnReadyChange;
  }, [onEarthReadyChange, onSaturnReadyChange, onSceneClick]);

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
        alpha: true,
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
    const hdrConfig = getHdrRenderTargetConfig(renderer, quality === "mobile" ? 2 : 4);
    let envRenderTarget: THREE.WebGLRenderTarget | null =
      stateRef.current.isIntroActive && hdrConfig.supported
        ? createSpaceEnvironmentTexture(renderer)
        : null;
    if (envRenderTarget) scene.environment = envRenderTarget.texture;
    else scene.add(createSaturnLightProbe());

    const camera = new THREE.PerspectiveCamera(THREE.MathUtils.radToDeg(0.768), 1.6, 0.1, 240);
    camera.position.set(0, 0, 4.95);
    camera.lookAt(0, 0, 0);
    scene.add(camera);

    const hdrPipeline = (() => {
      if (!hdrConfig.supported) return null;
      const composerRenderTarget = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        samples: hdrConfig.samples,
      });
      const composer = new EffectComposer(renderer, composerRenderTarget);
      const renderPass = new RenderPass(scene, camera);
      const outputPass = new OutputPass();
      const earthShader = createEarthGradeShader();
      const earthGradePass = new ShaderPass(new THREE.ShaderMaterial(earthShader));
      const solarFlare = createSolarLensFlareShader();
      const solarFlarePass = new ShaderPass(new THREE.ShaderMaterial(solarFlare));
      composer.addPass(renderPass);
      composer.addPass(outputPass);
      composer.addPass(earthGradePass);
      composer.addPass(solarFlarePass);
      return {
        composerRenderTarget,
        composer,
        renderPass,
        outputPass,
        earthGradePass,
        earthUniforms: earthShader.uniforms,
        solarFlare,
        solarFlarePass,
      };
    })();

    const lights = createObservatoryLights(scene);
    const baseHemiIntensity = lights.hemiLight.intensity;
    const baseRimIntensity = lights.rimLight.intensity;

    const sunDisc = createSolarDisc();
    scene.add(sunDisc);

    const loadedModels = new Map<WebglSceneKind, LoadedSceneEntry>();
    const loadedModelUrls: Partial<Record<WebglSceneKind, string>> = {};
    const requestedKinds = new Set<WebglSceneKind>();
    const inFlightKinds = new Set<WebglSceneKind>();
    const failedAttempts = new Map<WebglSceneKind, number>();
    const retryTimers = new Map<WebglSceneKind, number>();
    const bodyAlphas: Record<StageBodyKind, number> = {
      earth: 0,
      planetaria: 0,
      "black-hole": 0,
    };

    // Per-body base orientations applied to spinTarget so every body rotates in place around its center
    const baseQuaternions: Record<StageBodyKind, THREE.Quaternion> = {
      earth: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.45, 0.1)),
      planetaria: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.36, -0.44, -0.28)),
      "black-hole": new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, 0, THREE.MathUtils.degToRad(13)),
      ),
    };
    const spinAngles: Record<StageBodyKind, number> = {
      earth: 0,
      planetaria: 0,
      "black-hole": 0,
    };

    let disposed = false;
    let earthDrawn = false;
    let saturnDrawn = false;
    const onContextLost = () => {
      earthDrawn = false;
      saturnDrawn = false;
      onEarthReadyRef.current?.(false);
      onSaturnReadyRef.current?.(false);
      setWebglUnsupported(true);
    };
    const refreshEnvironment = () => {
      if (!hdrConfig.supported || (!envRenderTarget && !stateRef.current.isIntroActive)) return;
      envRenderTarget?.dispose();
      envRenderTarget = createSpaceEnvironmentTexture(renderer);
      scene.environment = envRenderTarget.texture;
    };
    const onContextRestored = () => {
      refreshEnvironment();
      for (const id of retryTimers.values()) window.clearTimeout(id);
      retryTimers.clear();
      failedAttempts.clear();
      stateRef.current.needsRender = true;
      setWebglUnsupported(false);
      requestModels();
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

    const loadBody = async (kind: StageBodyKind) => {
      inFlightKinds.add(kind);
      requestedKinds.add(kind);
      let entry: LoadedSceneEntry;
      let url: string;
      let permanentFailure = false;
      try {
        if (kind === "planetaria") {
          const { loadSaturnEntry } = await import("@/lib/observatory/saturn");
          if (disposed) return;
          entry = await loadSaturnEntry(quality, anisotropy);
          url = "procedural://saturn";
        } else if (kind === "black-hole") {
          const { createGargantuaBlackHoleEntry } = await import("@/lib/observatory/gargantua");
          if (disposed) return;
          entry = createGargantuaBlackHoleEntry();
          if (!verifyShaderProgram(renderer, entry.pivot, scene, camera)) {
            disposeObjectTree(entry.pivot);
            permanentFailure = true;
            throw new Error("Gargantua shader failed verification");
          }
          url = "procedural://gargantua-shader";
        } else {
          const { loadEarthEntry } = await import("@/lib/observatory/earth");
          if (disposed) return;
          entry = await loadEarthEntry(quality, anisotropy);
          url = "procedural://earth";
        }
      } catch {
        inFlightKinds.delete(kind);
        requestedKinds.delete(kind);
        const attempts = permanentFailure ? 3 : (failedAttempts.get(kind) ?? 0) + 1;
        failedAttempts.set(kind, attempts);
        if (!disposed && attempts < 3 && !retryTimers.has(kind)) {
          const timerId = window.setTimeout(() => {
            retryTimers.delete(kind);
            if (!disposed) requestModels();
          }, 1500);
          retryTimers.set(kind, timerId);
        }
        // The hero keeps the static first frame until the WebGL scene has rendered.
        if (!disposed && kind === "black-hole") setGargantuaFailed(true);
        return;
      }
      inFlightKinds.delete(kind);
      if (disposed) {
        disposeObjectTree(entry.pivot);
        return;
      }
      failedAttempts.delete(kind);
      const pendingTimer = retryTimers.get(kind);
      if (pendingTimer !== undefined) {
        window.clearTimeout(pendingTimer);
        retryTimers.delete(kind);
      }
      if (kind === "black-hole") setGargantuaFailed(false);
      loadedModels.set(kind, entry);
      loadedModelUrls[kind] = url;
      scene.add(entry.pivot);
      stateRef.current.needsRender = true;
    };

    const requestModels = () => {
      for (const kind of bodies) {
        if (kind === "earth" && !hdrConfig.supported) continue;
        if (loadedModels.has(kind) || inFlightKinds.has(kind) || retryTimers.has(kind)) continue;
        if ((failedAttempts.get(kind) ?? 0) >= 3) continue;
        if (shouldStartLoadingScene(kind, stateRef.current)) {
          void loadBody(kind);
        }
      }
    };
    requestModels();

    let currentLayout: ResponsiveStageLayout = computeResponsiveStageLayout(1.6);

    const frameBudget = createSceneFrameBudget();
    let deepSkyResolution = false;
    let basePixelRatio = 1;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(1, Math.round(rect.width));
      const height = Math.max(1, Math.round(rect.height));
      deepSkyResolution = stateRef.current.scrollProgress >= 0.5;
      basePixelRatio = getStagePixelRatio(
        width,
        height,
        window.devicePixelRatio || 1,
        quality,
        deepSkyResolution,
      );
      renderer.setPixelRatio(basePixelRatio);
      renderer.setSize(width, height, false);
      if (hdrPipeline) {
        hdrPipeline.composer.setPixelRatio(basePixelRatio);
        hdrPipeline.composer.setSize(width, height);
        hdrPipeline.earthUniforms.texel.value.set(1 / canvas.width, 1 / canvas.height);
      }
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      currentLayout = computeResponsiveStageLayout(camera.aspect);
      stateRef.current.needsRender = true;
    };

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : undefined;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    resize();

    const hitTestVisibleBody = (clientX: number, clientY: number): StageBodyKind | null => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;

      const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      let bestKind: StageBodyKind | null = null;
      let bestDist = Number.POSITIVE_INFINITY;
      const proj = new THREE.Vector3();

      for (const kind of bodies) {
        const entry = loadedModels.get(kind);
        if (!entry || !entry.pivot.visible || bodyAlphas[kind] < 0.08) continue;

        proj.copy(entry.pivot.position).project(camera);
        const cx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
        const cy = rect.top + (-proj.y * 0.5 + 0.5) * rect.height;
        const dz = Math.max(0.5, camera.position.z - entry.pivot.position.z);
        // Gargantua's pivot scale is one shadow radius. Include the luminous arcs.
        const worldRadius = (kind === "black-hole" ? 2 : TARGET_RADII[kind]) * entry.pivot.scale.x;
        const pxRadius = (worldRadius / (dz * tanHalfFov)) * 0.5 * rect.height * 1.15;

        const d = Math.hypot(clientX - cx, clientY - cy);
        if (d <= pxRadius && d < bestDist) {
          bestDist = d;
          bestKind = kind;
        }
      }
      return bestKind;
    };

    let bhShaderTime = 0;
    let activePointerId: number | null = null;
    let startX = 0;
    let startY = 0;
    let tapCancelled = false;
    const axisY = new THREE.Vector3(0, 1, 0);

    const onPointerDown = (e: PointerEvent) => {
      if (stateRef.current.isIntroActive || !hitTestVisibleBody(e.clientX, e.clientY)) {
        activePointerId = null;
        tapCancelled = false;
        return;
      }

      activePointerId = e.pointerId;
      startX = e.clientX;
      startY = e.clientY;
      tapCancelled = false;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId || tapCancelled) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) >= 6) {
        tapCancelled = true;
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      const moved = Math.hypot(e.clientX - startX, e.clientY - startY);
      const cancelledByDrag = tapCancelled;
      activePointerId = null;
      tapCancelled = false;
      if (!cancelledByDrag && moved < 6 && !stateRef.current.isIntroActive) {
        onSceneClickRef.current?.();
      }
    };

    const onPointerCancel = (e: PointerEvent) => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
        tapCancelled = false;
      }
    };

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
      const s = stateRef.current;
      const inDeepSky = s.scrollProgress >= 0.5;
      if (deepSkyResolution !== inDeepSky) resize();
      const layout = currentLayout;
      const idle = !s.needsRender;
      if (s.paused && idle) {
        lastTime = now;
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      let scale = 1;
      const settledEarth =
        s.introProgress === 0 && s.scrollProgress === 0 && loadedModels.has("earth");
      const settledSaturn =
        s.introProgress === 1 && s.scrollProgress === 0 && loadedModels.has("planetaria");
      const settledDisk = s.scrollProgress === 1 && loadedModels.has("black-hole");
      if (idle && (settledEarth || settledSaturn || settledDisk)) {
        // Keep Earth on the EffectComposer MSAA targets and preserve Saturn bands at CSS resolution.
        const next = frameBudget.sample(
          now,
          settledEarth ? 1 : settledSaturn ? Math.min(1, 1 / basePixelRatio) : 0.5,
        );
        if (next === null) {
          rafId = window.requestAnimationFrame(renderFrame);
          return;
        }
        scale = next;
      } else {
        frameBudget.reset();
      }
      // Both settled views bypass the composer. Leave its render targets intact.
      const ratio = basePixelRatio * scale;
      if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
      const dt = Math.min(inDeepSky ? 0.08 : 0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
      if (s.needsRender) requestModels();
      s.needsRender = false;

      const earthEntry = loadedModels.get("earth");
      const saturnEntry = loadedModels.get("planetaria");
      const bhEntry = loadedModels.get("black-hole");
      // Reduced motion starts paused via `effectivePaused`; an explicit resume plays all active bodies.
      const motion = computeAmbientMotionDelta(s.paused, dt, {
        isIntroActive: s.isIntroActive,
        blackHoleVisible: Boolean(bhEntry?.pivot.visible),
      });
      if (motion.diskSeconds > 0) bhShaderTime += motion.diskSeconds;
      if (motion.cloudSeconds > 0) earthEntry?.advanceCloudRotation?.(motion.cloudSeconds);
      spinAngles.earth += motion.earthSpin;
      spinAngles.planetaria += motion.saturnSpin;
      spinAngles["black-hole"] += motion.blackHoleSpin;

      let sunAlpha = 1;
      let sunWorldPos: readonly [number, number, number] = layout.sunPos;
      let lightBodyPos: readonly [number, number, number] | null = null;

      if (s.isIntroActive) {
        const journey = computeIntroJourneyState(s.introProgress, s.reducedMotion);
        setCameraFovRad(journey.fovRad);

        const camZ = s.reducedMotion
          ? s.introProgress < 0.5
            ? layout.earthStartDist
            : layout.saturnDist
          : s.introProgress < 0.42
            ? lerpScalar(layout.earthStartDist, layout.earthPullDist, journey.earthRevealFactor)
            : lerpScalar(
                layout.earthPullDist,
                layout.saturnDist,
                smoothstep01(0.42, 0.92, s.introProgress),
              );
        camera.position.set(0, 0, camZ);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();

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
          ambientSpinQuat.setFromAxisAngle(axisY, spinAngles.earth);
          earthEntry.spinTarget.quaternion.copy(baseQuaternions.earth).multiply(ambientSpinQuat);
          setGroupOpacity(earthEntry.pivot, journey.earthAlpha);
        }

        const saturnPosition = computeSaturnArrivalPosition(layout, camZ, journey.saturnArrival);
        if (saturnEntry) {
          saturnEntry.pivot.position.set(...saturnPosition);
          saturnEntry.pivot.scale.setScalar(layout.saturnScale);
          ambientSpinQuat.setFromAxisAngle(axisY, spinAngles.planetaria);
          saturnEntry.spinTarget.quaternion
            .copy(baseQuaternions.planetaria)
            .multiply(ambientSpinQuat);
          setGroupOpacity(saturnEntry.pivot, journey.saturnAlpha);
        }

        if (bhEntry) {
          bhEntry.pivot.visible = false;
        }

        if (journey.saturnArrival > 0) {
          activeBodyTarget.set(...saturnPosition);
        } else {
          activeBodyTarget.set(earthX, earthY, earthZ);
        }
      } else {
        const scroll = computeScrollJourneyState(s.scrollProgress, s.reducedMotion);
        const panPositions = computeScrollPanPositions(layout, camera.aspect, scroll);
        setCameraFovRad(scroll.fovRad);
        sunAlpha = scroll.sunAlpha;
        sunWorldPos = panPositions.sunPos;

        const camZ = lerpScalar(layout.saturnDist, layout.blackHoleDist, scroll.cameraDepthMix);
        camera.position.set(0, 0, camZ);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld();

        bodyAlphas.earth = 0;
        bodyAlphas.planetaria = scroll.saturnAlpha;
        bodyAlphas["black-hole"] = scroll.blackHoleAlpha;

        if (earthEntry) {
          earthEntry.pivot.visible = false;
        }

        if (saturnEntry) {
          saturnEntry.pivot.position.set(...panPositions.saturnPos);
          saturnEntry.pivot.scale.setScalar(layout.saturnScale);
          ambientSpinQuat.setFromAxisAngle(axisY, spinAngles.planetaria);
          saturnEntry.spinTarget.quaternion
            .copy(baseQuaternions.planetaria)
            .multiply(ambientSpinQuat);
          setGroupOpacity(saturnEntry.pivot, scroll.saturnAlpha);
        }

        if (bhEntry) {
          bhEntry.pivot.position.set(...panPositions.blackHolePos);
          bhEntry.pivot.scale.setScalar(layout.blackHoleScale);
          ambientSpinQuat.setFromAxisAngle(axisY, spinAngles["black-hole"]);
          bhEntry.spinTarget.quaternion
            .copy(baseQuaternions["black-hole"])
            .multiply(ambientSpinQuat);
          setGroupOpacity(bhEntry.pivot, scroll.blackHoleAlpha);
          bhEntry.updateShaderUniforms?.(camera, bhShaderTime, canvas.width, canvas.height);
        }

        const isTrackingSaturn = scroll.saturnAlpha >= 0.05;
        lightBodyPos = isTrackingSaturn ? layout.saturnPos : layout.blackHolePos;
        activeBodyTarget.set(
          ...(isTrackingSaturn ? panPositions.saturnPos : panPositions.blackHolePos),
        );
      }

      // Update distant visual Sun & match key directional light to its apparent position
      sunDisc.position.set(sunWorldPos[0], sunWorldPos[1], sunWorldPos[2]);
      const solarAppearance = computeSolarAppearance(s.introProgress, sunAlpha);
      sunDisc.visible = solarAppearance.opacity > 0.01;
      sunDisc.material.uniforms.uOpacity!.value = solarAppearance.opacity;
      sunDisc.material.uniforms.uLensLook!.value = solarAppearance.lensLook;

      const saturnMix = computeSaturnPostProcessMix(bodyAlphas.planetaria * (1 - bodyAlphas.earth));
      const dirTuple = computeSunLightDirection(
        layout.sunPos,
        lightBodyPos ?? [activeBodyTarget.x, activeBodyTarget.y, activeBodyTarget.z],
        bodyAlphas.earth,
        saturnMix.weight,
      );
      lights.keyLight.intensity = saturnMix.sunIntensity;
      lights.hemiLight.intensity = baseHemiIntensity * saturnMix.fillScale;
      lights.rimLight.intensity = baseRimIntensity * saturnMix.fillScale;
      sunDirVec.set(dirTuple[0], dirTuple[1], dirTuple[2]).normalize();
      updateObservatorySunLight(lights, sunDirVec, activeBodyTarget);
      if (earthEntry?.pivot.visible) {
        updateModelSunDirection(earthEntry.pivot, sunDirVec);
      }
      if (saturnEntry?.pivot.visible) {
        updateModelSunDirection(saturnEntry.pivot, sunDirVec);
        saturnEntry.updateShaderUniforms?.(camera, 0, canvas.width, canvas.height);
      }

      scene.environmentIntensity = OBSERVATORY_ENV_INTENSITY * saturnMix.environmentScale;
      const earthMix = computeEarthPostProcessMix(bodyAlphas.earth);
      renderer.toneMappingExposure = earthMix.exposure;

      // Saturn and Gargantua compute their glow locally and bypass full-screen passes.
      sunDisc.material.uniforms.uBloomStrength!.value = saturnMix.bloomStrength;
      if (hdrPipeline) {
        hdrPipeline.earthGradePass.enabled = Boolean(earthEntry) && bodyAlphas.earth > 0.005;
        hdrPipeline.solarFlarePass.enabled = updateSolarLensFlare(
          hdrPipeline.solarFlare.uniforms,
          sunDisc.position,
          camera,
          solarAppearance.ghostOpacity,
        );
      }

      if (
        hdrPipeline &&
        (hdrPipeline.earthGradePass.enabled || hdrPipeline.solarFlarePass.enabled)
      ) {
        if (hdrPipeline.earthGradePass.enabled && earthEntry) {
          const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
          hdrPipeline.earthUniforms.earthCenter.value
            .copy(earthEntry.pivot.position)
            .sub(camera.position);
          hdrPipeline.earthUniforms.earthRadius.value =
            TARGET_RADII.earth * earthEntry.pivot.scale.x;
          hdrPipeline.earthUniforms.halfFrustum.value.set(camera.aspect * tanHalfFov, tanHalfFov);
        }
        hdrPipeline.earthUniforms.bloom.value = earthMix.bloom;
        hdrPipeline.earthUniforms.sharpen.value = earthMix.sharpen;
        hdrPipeline.earthUniforms.saturation.value = earthMix.saturation;
        hdrPipeline.composer.render();
      } else {
        renderer.render(scene, camera);
      }

      if (
        !earthDrawn &&
        hdrConfig.supported &&
        earthEntry?.pivot.visible &&
        !renderer.getContext().isContextLost()
      ) {
        earthDrawn = true;
        onEarthReadyRef.current?.(true);
      }
      if (!saturnDrawn && saturnEntry?.pivot.visible && !renderer.getContext().isContextLost()) {
        saturnDrawn = true;
        onSaturnReadyRef.current?.(true);
      }

      window.__POLARIS_STAGE_STATE__ = {
        cameraPos: [camera.position.x, camera.position.y, camera.position.z],
        sunWorldPos: [sunDisc.position.x, sunDisc.position.y, sunDisc.position.z],
        lightDir: [sunDirVec.x, sunDirVec.y, sunDirVec.z],
        loadedModels: [...loadedModels.keys()],
        loadedModelUrls: { ...loadedModelUrls },
        requestedModels: [...requestedKinds],
        introProgress: s.introProgress,
        scrollProgress: s.scrollProgress,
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
      for (const id of retryTimers.values()) window.clearTimeout(id);
      retryTimers.clear();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointercancel", onPointerCancel);

      sunDisc.material.dispose();
      sunDisc.geometry.dispose();
      for (const entry of loadedModels.values()) {
        disposeObjectTree(entry.pivot);
      }
      loadedModels.clear();
      envRenderTarget?.dispose();
      if (hdrPipeline) {
        hdrPipeline.solarFlarePass.dispose();
        hdrPipeline.earthGradePass.dispose();
        hdrPipeline.outputPass.dispose();
        hdrPipeline.renderPass.dispose();
        hdrPipeline.composer.dispose();
        hdrPipeline.composerRenderTarget.dispose();
      }
      renderer.dispose();
    };
  }, []);

  const showPoster = (webglUnsupported || gargantuaFailed) && scrollProgress >= 0.5;
  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden={webglUnsupported || showPoster}
        aria-label="Escena interactiva 3D del cielo y objetos astronómicos en WebGL"
        className={`block h-full w-full touch-pan-y select-none ${className}`}
      />
      {showPoster && (
        <div
          role="img"
          aria-label="Gargantua, agujero negro con un disco de plasma blanco y cobrizo"
          className="pointer-events-none absolute inset-0 bg-black bg-[url('/gargantua.webp')] bg-cover bg-[position:29%_46%] portrait:bg-[url('/gargantua-mobile.webp')] portrait:bg-[position:37%_43%]"
        />
      )}
    </>
  );
}
