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
  computeEarthPostProcessMix,
  computeSaturnPostProcessMix,
  createEarthGradeShader,
  configureObservatoryRenderer,
  createObservatoryGltfLoader,
  createObservatoryLights,
  createSpaceEnvironmentTexture,
  createStarSpriteTexture,
  createSolarDisc,
  createSolarLensFlareShader,
  disposeObjectTree,
  setGroupOpacity,
  updateModelSunDirection,
  updateObservatorySunLight,
  updateSolarLensFlare,
} from "@/lib/observatory/three-stage";
import {
  type ResponsiveStageLayout,
  type SceneQuality,
  type WebglSceneKind,
  computeIntroJourneyState,
  computeResponsiveStageLayout,
  computeSaturnArrivalPosition,
  computeSolarAppearance,
  computeScrollJourneyState,
  computeSunLightDirection,
  createGargantuaFrameBudget,
  getEffectiveAnisotropy,
  getModelUrlForScene,
  getSceneSpinDirection,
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
  readonly bodies: Record<DraggableBodyKind, PolarisBodyTelemetry>;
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
  const [gargantuaFailed, setGargantuaFailed] = useState(false);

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
    const earthShader = createEarthGradeShader();
    const earthGradePass = new ShaderPass(new THREE.ShaderMaterial(earthShader));
    const earthUniforms = earthShader.uniforms;
    const solarFlare = createSolarLensFlareShader();
    const solarFlarePass = new ShaderPass(new THREE.ShaderMaterial(solarFlare));
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
    composer.addPass(earthGradePass);
    composer.addPass(solarFlarePass);

    const lights = createObservatoryLights(scene);
    const baseHemiIntensity = lights.hemiLight.intensity;
    const baseRimIntensity = lights.rimLight.intensity;

    const starTexture = createStarSpriteTexture();

    const sunDisc = createSolarDisc();
    scene.add(sunDisc);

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
      planetaria: new THREE.Quaternion().setFromEuler(new THREE.Euler(0.36, -0.44, -0.28)),
      "black-hole": new THREE.Quaternion().setFromEuler(
        new THREE.Euler(0, 0, -THREE.MathUtils.degToRad(13)),
      ),
    };
    const spinAngles: Record<DraggableBodyKind, number> = {
      earth: 0,
      planetaria: 0,
      "black-hole": 0,
    };

    let disposed = false;
    const onContextLost = () => setWebglUnsupported(true);
    const onContextRestored = () => {
      stateRef.current.needsRender = true;
      setWebglUnsupported(false);
    };
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", onContextRestored);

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
          scene.add(entry.pivot);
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
      if (kind === "black-hole") {
        if (requestedKinds.has(kind)) return;
        requestedKinds.add(kind);
        void import("@/lib/observatory/gargantua")
          .then(({ createGargantuaBlackHoleEntry }) => {
            if (disposed) return;
            const entry = createGargantuaBlackHoleEntry();
            loadedModels.set(kind, entry);
            loadedModelUrls[kind] = "procedural://gargantua-shader";
            scene.add(entry.pivot);
            stateRef.current.needsRender = true;
          })
          .catch(() => {
            if (!disposed) setGargantuaFailed(true);
          });
        return;
      }
      const modelUrl = getModelUrlForScene(kind);
      if (!modelUrl) return;

      requestedKinds.add(kind);
      loadingKinds.add(kind);
      loadFromUrl(kind, modelUrl);
    };

    ensureSceneModel("earth");

    let currentLayout: ResponsiveStageLayout = computeResponsiveStageLayout(1.6);

    const diskBudget = createGargantuaFrameBudget();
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
      composer.setPixelRatio(basePixelRatio);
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
        // Scrub the orbiting plasma without tilting the disk, even while paused.
        if (dragBody === "black-hole") bhShaderTime += dx * 0.016;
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
      const s = stateRef.current;
      const inDeepSky = s.scrollProgress >= 0.5;
      if (deepSkyResolution !== inDeepSky) resize();
      const layout = currentLayout;
      const idle = !s.needsRender && dragMode !== "rotating";
      if (s.paused && idle) {
        lastTime = now;
        rafId = window.requestAnimationFrame(renderFrame);
        return;
      }

      let scale = 1;
      if (s.scrollProgress === 1 && idle && loadedModels.has("black-hole")) {
        const next = diskBudget.sample(now);
        if (next === null) {
          rafId = window.requestAnimationFrame(renderFrame);
          return;
        }
        scale = next;
      } else {
        diskBudget.reset();
      }
      // The settled disk bypasses the composer. Leave its render targets intact.
      const ratio = basePixelRatio * scale;
      if (ratio !== renderer.getPixelRatio()) renderer.setPixelRatio(ratio);
      const dt = Math.min(inDeepSky ? 0.08 : 0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;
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
      const saturnEntry = loadedModels.get("planetaria");
      const bhEntry = loadedModels.get("black-hole");
      // Reduced motion starts paused. An explicit resume can still play the disk.
      if (!s.paused && bhEntry?.pivot.visible) bhShaderTime += dt;
      if (!s.paused && !s.reducedMotion) {
        if (s.isIntroActive) earthEntry?.advanceCloudRotation?.(dt);
        spinAngles.earth += dt * 0.045;
        spinAngles.planetaria += dt * 0.07;
        spinAngles["black-hole"] += dt * 0.08;
      }

      let sunAlpha = 1;

      if (s.isIntroActive) {
        const journey = computeIntroJourneyState(s.introProgress, s.reducedMotion);
        setCameraFovRad(journey.fovRad);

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
          ambientSpinQuat.setFromAxisAngle(
            axisY,
            spinAngles.earth * getSceneSpinDirection("earth"),
          );
          earthEntry.spinTarget.quaternion.copy(userQuaternions.earth).multiply(ambientSpinQuat);
          setGroupOpacity(earthEntry.pivot, journey.earthAlpha);
        }

        const saturnPosition = computeSaturnArrivalPosition(layout, camZ, journey.saturnArrival);
        if (saturnEntry) {
          saturnEntry.pivot.position.set(...saturnPosition);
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

        if (journey.saturnArrival > 0) {
          activeBodyTarget.set(...saturnPosition);
        } else {
          activeBodyTarget.set(earthX, earthY, earthZ);
        }
      } else {
        const scroll = computeScrollJourneyState(s.scrollProgress, s.reducedMotion);
        setCameraFovRad(scroll.fovRad);
        sunAlpha = scroll.sunAlpha;

        const camZ = lerpScalar(
          layout.saturnDist,
          layout.blackHoleDist,
          smoothstep01(0.15, 0.85, s.scrollProgress),
        );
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
          bhEntry.updateShaderUniforms?.(camera, bhShaderTime, canvas.width, canvas.height);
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
      sunDisc.position.set(layout.sunPos[0], layout.sunPos[1], layout.sunPos[2]);
      const solarAppearance = computeSolarAppearance(s.introProgress, sunAlpha);
      sunDisc.visible = solarAppearance.opacity > 0.01;
      sunDisc.material.uniforms.uOpacity!.value = solarAppearance.opacity;
      sunDisc.material.uniforms.uLensLook!.value = solarAppearance.lensLook;

      const saturnMix = computeSaturnPostProcessMix(bodyAlphas.planetaria * (1 - bodyAlphas.earth));
      const dirTuple = computeSunLightDirection(
        layout.sunPos,
        [activeBodyTarget.x, activeBodyTarget.y, activeBodyTarget.z],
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

      scene.environmentIntensity = OBSERVATORY_ENV_INTENSITY * saturnMix.environmentScale;
      const earthMix = computeEarthPostProcessMix(bodyAlphas.earth);
      earthGradePass.enabled = Boolean(earthEntry) && bodyAlphas.earth > 0.005;
      renderer.toneMappingExposure = earthMix.exposure;

      solarFlarePass.enabled = updateSolarLensFlare(
        solarFlare.uniforms,
        sunDisc.position,
        camera,
        solarAppearance.ghostOpacity,
      );

      // Gargantua computes its own light scattering and tone mapping.
      bloomPass.strength = saturnMix.bloomStrength;
      bloomPass.enabled = bloomPass.strength > 0.005;
      bloomPass.radius = lerpScalar(0.36, 0.42, saturnMix.weight);
      bloomPass.threshold = lerpScalar(0.92, 0.62, saturnMix.weight);
      if (earthGradePass.enabled || solarFlarePass.enabled || bloomPass.enabled) {
        if (earthGradePass.enabled && earthEntry) {
          const tanHalfFov = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
          earthUniforms.earthCenter.value.copy(earthEntry.pivot.position).sub(camera.position);
          earthUniforms.earthRadius.value = TARGET_RADII.earth * earthEntry.pivot.scale.x;
          earthUniforms.halfFrustum.value.set(camera.aspect * tanHalfFov, tanHalfFov);
        }
        earthUniforms.bloom.value = earthMix.bloom;
        earthUniforms.sharpen.value = earthMix.sharpen;
        earthUniforms.saturation.value = earthMix.saturation;
        composer.render();
      } else {
        renderer.render(scene, camera);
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
      starTexture?.dispose();
      envRenderTarget.dispose();
      solarFlarePass.dispose();
      earthGradePass.dispose();
      outputPass.dispose();
      bloomPass.dispose();
      renderPass.dispose();
      composer.dispose();
      composerRenderTarget.dispose();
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
        className={`block h-full w-full cursor-grab touch-pan-y select-none active:cursor-grabbing ${className}`}
      />
      {showPoster && (
        <div
          role="img"
          aria-label="Gargantua, agujero negro con un disco de plasma blanco y cobrizo"
          className="pointer-events-none absolute inset-0 bg-black bg-[url('/gargantua.webp')] bg-cover bg-[position:71%_46%] portrait:bg-[url('/gargantua-mobile.webp')] portrait:bg-[position:63%_43%]"
        />
      )}
    </>
  );
}
