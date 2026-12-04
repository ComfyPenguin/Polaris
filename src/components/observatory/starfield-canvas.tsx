"use client";

import { useEffect, useRef, useState } from "react";
import {
  type OrbitalCameraState,
  PARTICLE_STRIDE_FLOATS,
  type SceneQuality,
  type WebglSceneKind,
  generateSceneData,
  generateStarfieldData,
  stepOrbitalCamera,
} from "@/lib/observatory/webgl-scenes";

export interface StarfieldCanvasProps {
  readonly activeScene: WebglSceneKind;
  readonly introProgress: number;
  readonly paused: boolean;
  readonly reducedMotion: boolean;
  readonly className?: string;
}

interface GpuLayerBuffer {
  readonly buffer: WebGLBuffer;
  readonly count: number;
}

interface CachedSceneGpu {
  readonly glow: GpuLayerBuffer | null;
  readonly dust: GpuLayerBuffer | null;
  readonly core: GpuLayerBuffer;
}

const VERTEX_SHADER = `
  precision mediump float;
  attribute vec3 aPos;
  attribute vec4 aColor;
  attribute float aSize;

  uniform mat4 uView;
  uniform mat4 uProj;
  uniform float uAngle;
  uniform float uPointScale;
  uniform float uMaxPointSize;

  varying vec4 vColor;

  void main() {
    float c = cos(uAngle);
    float s = sin(uAngle);
    vec3 rotated = vec3(
      aPos.x * c - aPos.z * s,
      aPos.y,
      aPos.x * s + aPos.z * c
    );
    vec4 mvPos = uView * vec4(rotated, 1.0);
    gl_Position = uProj * mvPos;
    float dist = max(0.55, -mvPos.z);
    gl_PointSize = clamp((aSize * uPointScale) / dist, 1.0, uMaxPointSize);
    vColor = aColor;
  }
`;

const FRAGMENT_SHADER = `
  precision mediump float;
  uniform float uMode;
  varying vec4 vColor;

  void main() {
    vec2 p = gl_PointCoord - vec2(0.5);
    float d2 = dot(p, p);
    if (d2 > 0.25) discard;
    float d = sqrt(d2);
    float profile = 0.0;
    if (uMode < 0.5) {
      float edge = 1.0 - smoothstep(0.16, 0.48, d);
      profile = exp(-d2 * 10.2) * edge;
    } else {
      float edge = 1.0 - smoothstep(0.24, 0.49, d);
      profile = (exp(-d2 * 42.0) + 0.30 * exp(-d2 * 9.5)) * edge;
    }
    gl_FragColor = vec4(vColor.rgb, vColor.a * profile);
  }
`;

const SCENE_CAMERAS: Record<WebglSceneKind, OrbitalCameraState> = {
  earth: { yaw: 0.35, pitch: 0.22, dist: 9.4, panY: 0.0 },
  planetaria: { yaw: 0.48, pitch: 0.34, dist: 10.6, panY: 1.55 },
  galaxias: { yaw: 0.45, pitch: 0.44, dist: 11.4, panY: 1.75 },
  nebulosas: { yaw: -0.3, pitch: 0.26, dist: 10.2, panY: 1.45 },
  cumulos: { yaw: 0.2, pitch: 0.32, dist: 10.8, panY: 1.55 },
};

function perspectiveMatrix(
  fovRad: number,
  aspect: number,
  near: number,
  far: number,
): Float32Array {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect,
    0,
    0,
    0,
    0,
    f,
    0,
    0,
    0,
    0,
    (far + near) * nf,
    -1,
    0,
    0,
    2 * far * near * nf,
    0,
  ]);
}

function lookAtMatrix(
  eye: readonly [number, number, number],
  target: readonly [number, number, number],
): Float32Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;

  // up = [0, 1, 0]
  let xx = zz;
  const xy = 0;
  let xz = -zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  return new Float32Array([
    xx,
    yx,
    zx,
    0,
    xy,
    yy,
    zy,
    0,
    xz,
    yz,
    zz,
    0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string,
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function uploadBuffer(gl: WebGLRenderingContext, data: Float32Array): GpuLayerBuffer | null {
  if (data.length === 0) return null;
  const buffer = gl.createBuffer();
  if (!buffer) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return { buffer, count: data.length / PARTICLE_STRIDE_FLOATS };
}

/**
 * Shared 100% procedural WebGL 3D sky, Earth orbital pull-back, and celestial category renderer.
 */
export function StarfieldCanvas({
  activeScene,
  introProgress,
  paused,
  reducedMotion,
  className = "",
}: StarfieldCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [webglUnsupported, setWebglUnsupported] = useState(false);

  const stateRef = useRef({
    activeScene,
    introProgress,
    paused,
    reducedMotion,
    targetCam: { ...SCENE_CAMERAS[activeScene] } as OrbitalCameraState,
    currentCam: { yaw: 0.35, pitch: 0.48, dist: 4.15, panY: 2.35 } as OrbitalCameraState,
  });

  useEffect(() => {
    const prevScene = stateRef.current.activeScene;
    stateRef.current.activeScene = activeScene;
    stateRef.current.introProgress = introProgress;
    stateRef.current.paused = paused;
    stateRef.current.reducedMotion = reducedMotion;

    if (activeScene === "earth") {
      const t = introProgress;
      stateRef.current.targetCam = {
        yaw: 0.18 + t * 0.24,
        pitch: 0.48 + (0.22 - 0.48) * t,
        dist: 4.15 + (9.4 - 4.15) * t,
        panY: 2.35 * (1 - t),
      };
    } else if (prevScene !== activeScene) {
      const preset = SCENE_CAMERAS[activeScene];
      stateRef.current.targetCam = {
        ...preset,
        yaw: stateRef.current.currentCam.yaw + 0.55,
      };
    }
  }, [activeScene, introProgress, paused, reducedMotion]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl =
      canvas.getContext("webgl", {
        alpha: false,
        antialias: true,
        depth: false,
        powerPreference: "high-performance",
      }) ||
      (canvas.getContext("experimental-webgl", {
        alpha: false,
        antialias: true,
        depth: false,
      }) as WebGLRenderingContext | null);

    if (!gl) {
      setWebglUnsupported(true);
      return;
    }

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    const program = vert && frag ? gl.createProgram() : null;
    if (!vert || !frag || !program) {
      setWebglUnsupported(true);
      return;
    }

    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      setWebglUnsupported(true);
      return;
    }
    gl.useProgram(program);

    const loc = {
      aPos: gl.getAttribLocation(program, "aPos"),
      aColor: gl.getAttribLocation(program, "aColor"),
      aSize: gl.getAttribLocation(program, "aSize"),
      uView: gl.getUniformLocation(program, "uView"),
      uProj: gl.getUniformLocation(program, "uProj"),
      uAngle: gl.getUniformLocation(program, "uAngle"),
      uPointScale: gl.getUniformLocation(program, "uPointScale"),
      uMaxPointSize: gl.getUniformLocation(program, "uMaxPointSize"),
      uMode: gl.getUniformLocation(program, "uMode"),
    };

    const quality: SceneQuality = window.innerWidth < 768 ? "mobile" : "high";
    const bgLayer = uploadBuffer(gl, generateStarfieldData(quality));
    const sceneCache = new Map<WebglSceneKind, CachedSceneGpu>();

    const glCtx: WebGLRenderingContext = gl;

    const getSceneGpu = (kind: WebglSceneKind): CachedSceneGpu | null => {
      const existing = sceneCache.get(kind);
      if (existing) return existing;
      const generated = generateSceneData(kind, quality);
      const core = uploadBuffer(glCtx, generated.core);
      if (!core) return null;
      const entry: CachedSceneGpu = {
        glow: uploadBuffer(glCtx, generated.glow),
        dust: uploadBuffer(glCtx, generated.dust),
        core,
      };
      sceneCache.set(kind, entry);
      return entry;
    };

    const pointRange = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
    const hardwareMaxPoint = pointRange?.[1] ?? 64;
    const strideBytes = PARTICLE_STRIDE_FLOATS * 4;

    let dpr = 1;
    let projMatrix = perspectiveMatrix(0.76, 1.6, 0.1, 160);

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const maxDpr = quality === "mobile" ? 1.5 : 2;
      dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
      const width = Math.max(1, Math.round(rect.width * dpr));
      const height = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
      projMatrix = perspectiveMatrix(0.76, canvas.width / Math.max(1, canvas.height), 0.1, 160);
    };

    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : undefined;
    observer?.observe(canvas);
    window.addEventListener("resize", resize);
    resize();

    let activePointerId: number | null = null;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      activePointerId = e.pointerId;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointerId !== e.pointerId) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      stateRef.current.targetCam = {
        ...stateRef.current.targetCam,
        yaw: stateRef.current.targetCam.yaw - dx * 0.006,
        pitch: Math.max(-1.42, Math.min(1.42, stateRef.current.targetCam.pitch + dy * 0.005)),
      };
    };

    const onPointerRelease = (e: PointerEvent) => {
      if (activePointerId === e.pointerId) {
        activePointerId = null;
      }
    };

    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerup", onPointerRelease);
    canvas.addEventListener("pointercancel", onPointerRelease);

    const drawLayer = (
      layer: GpuLayerBuffer,
      angle: number,
      mode: number,
      cap: number,
      srcFactor: number,
      dstFactor: number,
    ) => {
      gl.blendFunc(srcFactor, dstFactor);
      gl.uniform1f(loc.uAngle, angle);
      gl.uniform1f(loc.uMode, mode);
      gl.uniform1f(loc.uMaxPointSize, Math.min(hardwareMaxPoint, cap * dpr));

      gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
      gl.enableVertexAttribArray(loc.aPos);
      gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, strideBytes, 0);
      gl.enableVertexAttribArray(loc.aColor);
      gl.vertexAttribPointer(loc.aColor, 4, gl.FLOAT, false, strideBytes, 12);
      gl.enableVertexAttribArray(loc.aSize);
      gl.vertexAttribPointer(loc.aSize, 1, gl.FLOAT, false, strideBytes, 28);

      gl.drawArrays(gl.POINTS, 0, layer.count);
    };

    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    let rafId = 0;
    let lastTime = performance.now();
    let spinAngle = 0.4;

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) * 0.001));
      lastTime = now;

      const s = stateRef.current;
      s.currentCam = stepOrbitalCamera(s.currentCam, s.targetCam, dt, 7.5);
      if (!s.paused && !s.reducedMotion) {
        spinAngle += dt * (s.activeScene === "earth" ? 0.055 : 0.085);
      }

      const cosPitch = Math.cos(s.currentCam.pitch);
      const eye: [number, number, number] = [
        s.currentCam.dist * cosPitch * Math.sin(s.currentCam.yaw),
        s.currentCam.panY + s.currentCam.dist * Math.sin(s.currentCam.pitch),
        s.currentCam.dist * cosPitch * Math.cos(s.currentCam.yaw),
      ];
      const viewMatrix = lookAtMatrix(eye, [0, s.currentCam.panY, 0]);

      gl.clearColor(0.014, 0.024, 0.055, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.uniformMatrix4fv(loc.uProj, false, projMatrix);
      gl.uniformMatrix4fv(loc.uView, false, viewMatrix);
      gl.uniform1f(loc.uPointScale, canvas.height * 0.9);

      if (bgLayer) {
        drawLayer(bgLayer, 0, 1, 4.5, gl.SRC_ALPHA, gl.ONE);
      }

      const sceneGpu = getSceneGpu(s.activeScene);
      if (sceneGpu) {
        if (sceneGpu.glow) {
          drawLayer(sceneGpu.glow, spinAngle, 0, 140, gl.SRC_ALPHA, gl.ONE);
        }
        if (sceneGpu.dust) {
          drawLayer(sceneGpu.dust, spinAngle, 0, 105, gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }
        drawLayer(sceneGpu.core, spinAngle, 1, 24, gl.SRC_ALPHA, gl.ONE);
      }

      rafId = window.requestAnimationFrame(renderFrame);
    };

    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", onPointerRelease);
      canvas.removeEventListener("pointercancel", onPointerRelease);

      if (bgLayer) gl.deleteBuffer(bgLayer.buffer);
      for (const cached of sceneCache.values()) {
        if (cached.glow) gl.deleteBuffer(cached.glow.buffer);
        if (cached.dust) gl.deleteBuffer(cached.dust.buffer);
        gl.deleteBuffer(cached.core.buffer);
      }
      gl.deleteProgram(program);
      gl.deleteShader(vert);
      gl.deleteShader(frag);
    };
  }, []);

  if (webglUnsupported) {
    return (
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_72%,rgba(56,189,248,0.22),rgba(10,18,38,0.6)_42%,rgba(4,7,15,0.98)_76%)] ${className}`}
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-label="Escena interactiva 3D del cielo y objetos astronómicos en WebGL"
      className={`block h-full w-full cursor-grab touch-none select-none active:cursor-grabbing ${className}`}
    />
  );
}
