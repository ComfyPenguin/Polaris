import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import {
  OBSERVATORY_ENV_INTENSITY,
  applyEarthNightTerminatorShader,
  computeEarthPostProcessMix,
  computeSaturnPostProcessMix,
  configureObservatoryRenderer,
  createObservatoryLights,
  createSaturnLightProbe,
  createSolarDisc,
  createSolarLensFlareShader,
  getHdrRenderTargetConfig,
  polishLoadedModel,
  updateModelSunDirection,
  updateObservatorySunLight,
  updateSolarLensFlare,
  verifyShaderProgram,
} from "@/lib/observatory/three-stage";

function buildEarthTestRoot() {
  const root = new THREE.Group();
  const geo = new THREE.SphereGeometry(1, 8, 8);

  const planetMat = new THREE.MeshPhysicalMaterial({ name: "Planet" });
  planetMat.map = new THREE.Texture();
  planetMat.emissiveMap = new THREE.Texture();
  const planetMesh = new THREE.Mesh(geo.clone(), planetMat);

  const cloudMat = new THREE.MeshPhysicalMaterial({ name: "Planet.001" });
  cloudMat.map = new THREE.Texture();
  const cloudMesh = new THREE.Mesh(geo.clone(), cloudMat);

  const atmosMat = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: new THREE.Vector3(1, 0, 0) },
      uOpacity: { value: 1 },
    },
  });
  const atmosMesh = new THREE.Mesh(geo, atmosMat);
  atmosMesh.renderOrder = 3;

  root.add(planetMesh, cloudMesh, atmosMesh);
  return { root, planetMesh, cloudMesh, atmosMesh, planetMat, cloudMat, atmosMat };
}

function buildSaturnTestRoot() {
  const root = new THREE.Group();
  const geo = new THREE.BoxGeometry(1, 1, 1);

  const bodyMat = new THREE.MeshPhysicalMaterial({
    name: "saturn1_A",
    color: new THREE.Color(0.55, 0.55, 0.55),
    roughness: 1.0,
    metalness: 0,
  });
  bodyMat.map = new THREE.Texture();
  bodyMat.roughnessMap = new THREE.Texture();
  bodyMat.specularColorMap = new THREE.Texture();
  const bodyMesh = new THREE.Mesh(geo.clone(), bodyMat);

  const diskMat = new THREE.MeshStandardMaterial({
    name: "saturn2_B",
    color: new THREE.Color(1, 1, 1),
    roughness: 0.85,
  });
  const diskMesh = new THREE.Mesh(geo, diskMat);

  root.add(bodyMesh, diskMesh);
  return { root, bodyMesh, diskMesh, bodyMat, diskMat };
}

describe("Observatory shared Three.js stage", () => {
  it("exports calibrated environment intensity", () => {
    expect(OBSERVATORY_ENV_INTENSITY).toBe(0.14);
  });

  it("lights a direct Saturn visit with the same warm key and cool bounce without a GPU bake", () => {
    const probe = createSaturnLightProbe();
    const irradiance = (x: number, y: number, z: number) =>
      probe.sh
        .getIrradianceAt(new THREE.Vector3(x, y, z).normalize(), new THREE.Vector3())
        .multiplyScalar(probe.intensity);
    const key = irradiance(22, 9, 10);
    const bounce = irradiance(-16, -6, -12);
    expect(key.x).toBeGreaterThan(key.z);
    expect(key.x).toBeCloseTo(0.016, 2);
    expect(bounce.z).toBeGreaterThan(bounce.x);
    expect(bounce.z).toBeLessThan(key.x);
    expect(bounce.x).toBeGreaterThan(0);
  });

  it("configures renderer color space, tone mapping, exposure, shadows, and clear color", () => {
    const setClearColor = vi.fn();
    const fakeRenderer = {
      outputColorSpace: "",
      toneMapping: 0,
      toneMappingExposure: 0,
      shadowMap: { enabled: false, type: 0 },
      setClearColor,
    } as unknown as THREE.WebGLRenderer;

    configureObservatoryRenderer(fakeRenderer);

    expect(fakeRenderer.outputColorSpace).toBe(THREE.SRGBColorSpace);
    expect(fakeRenderer.toneMapping).toBe(THREE.ACESFilmicToneMapping);
    expect(fakeRenderer.toneMappingExposure).toBe(1.03);
    expect(fakeRenderer.shadowMap.enabled).toBe(true);
    expect(fakeRenderer.shadowMap.type).toBe(THREE.PCFShadowMap);
    expect(setClearColor).toHaveBeenCalledWith(0x000000, 0);
  });

  it("adds high-contrast solar key light, exposes light handles, and updates Sun direction safely", () => {
    const scene = new THREE.Scene();
    const lights = createObservatoryLights(scene);

    expect(lights.keyLight.intensity).toBe(2.85);
    expect(lights.rimLight.intensity).toBe(0.14);
    expect(lights.hemiLight.intensity).toBe(0.06);
    expect(scene.children).toContain(lights.keyLight.target);
    expect(scene.children).toContain(lights.rimLight);

    const sunDir = new THREE.Vector3(-0.6, 0.4, 0.3).normalize();
    const targetPos = new THREE.Vector3(2.4, -1.6, 0);
    updateObservatorySunLight(lights, sunDir, targetPos);
    expect(lights.keyLight.target.position.x).toBeCloseTo(2.4, 5);
    expect(lights.keyLight.target.position.y).toBeCloseTo(-1.6, 5);
    expect(lights.keyLight.position.x).toBeLessThan(targetPos.x);
    expect(lights.keyLight.position.y).toBeGreaterThan(targetPos.y);
  });

  it("tunes Earth ocean roughness, night terminator shader, additive clouds, and synchronizes uSunDir", () => {
    const earth = buildEarthTestRoot();
    polishLoadedModel(earth.root, "earth", 8);

    const oceanShader = {
      uniforms: {},
      vertexShader: "#include <common>\n#include <beginnormal_vertex>",
      fragmentShader:
        "#include <common>\n#include <roughnessmap_fragment>\n#include <emissivemap_fragment>",
    };
    earth.planetMat.onBeforeCompile(
      oceanShader as Parameters<THREE.Material["onBeforeCompile"]>[0],
      {} as THREE.WebGLRenderer,
    );

    expect(oceanShader.fragmentShader).toContain("roughnessFactor = max(roughnessFactor, 0.32)");
    expect(oceanShader.fragmentShader).toContain("polarisNightMask");
    expect(earth.planetMat.customProgramCacheKey?.()).toBe("polaris-earth-ocean-night");
    expect(earth.planetMat.transparent).toBe(false);
    expect(earth.planetMat.map?.anisotropy).toBe(8);
    expect(earth.planetMat.emissiveMap?.anisotropy).toBe(8);

    expect(earth.cloudMat.blending).toBe(THREE.AdditiveBlending);
    expect(earth.cloudMat.transparent).toBe(true);
    expect(earth.cloudMat.depthWrite).toBe(false);
    expect(earth.cloudMat.map?.anisotropy).toBe(8);
    expect(earth.cloudMesh.renderOrder).toBeGreaterThan(earth.planetMesh.renderOrder);

    const nextSunDir = new THREE.Vector3(-0.7, 0.5, 0.25).normalize();
    updateModelSunDirection(earth.root, nextSunDir);
    const planetUniform = earth.planetMat.userData.sunDirUniform as { value: THREE.Vector3 };
    const atmosUniform = earth.atmosMat.uniforms.uSunDir as { value: THREE.Vector3 };
    expect(planetUniform.value.x).toBeCloseTo(nextSunDir.x, 5);
    expect(atmosUniform.value.y).toBeCloseTo(nextSunDir.y, 5);

    const customMat = new THREE.MeshStandardMaterial({ name: "custom" });
    applyEarthNightTerminatorShader(customMat, new THREE.Vector3(1, 0, 0));
    expect(customMat.customProgramCacheKey?.()).toBe("polaris-earth-night-terminator-v1");
    expect(customMat.userData.sunDirUniform).toBeDefined();
  });

  it("frames the solar glare around a fixed angular disc and supports scene fades", () => {
    const sun = createSolarDisc();
    const haloDiameter = sun.geometry.parameters.width;
    const diskDiameter = 2 * Math.tan((0.53 * Math.PI) / 360);
    expect(haloDiameter / diskDiameter).toBeGreaterThanOrEqual(8);
    expect(haloDiameter / sun.material.uniforms.uHaloRatio!.value).toBeCloseTo(diskDiameter, 6);
    expect(sun.geometry.parameters.height).toBe(haloDiameter);
    expect(sun.material.depthWrite).toBe(false);
    expect(sun.material.transparent).toBe(true);
    expect(sun.material.uniforms.uOpacity!.value).toBe(1);
    expect(sun.material.uniforms.uLensLook!.value).toBe(1);
    expect(sun.material.uniforms.uBloomStrength!.value).toBe(0);
  });

  it("renders the solar halo with inverse-power-law optical scattering and straight-line diffraction instead of polar starburst wedges", () => {
    const sun = createSolarDisc();
    const frag = sun.material.fragmentShader;

    expect(frag).not.toContain("atan(");
    expect(frag).not.toMatch(/cos\(\s*\d+\.?\s*\*\s*\(?\s*angle/);

    expect(frag).toContain("diffractionSpike");
    expect(frag).toContain("opticalAureole");
    expect(frag).toContain("#include <tonemapping_fragment>");
    expect(frag).toContain("#include <colorspace_fragment>");
  });

  it("tracks the projected Sun and fades lens reflections out with the source", () => {
    const { uniforms } = createSolarLensFlareShader();
    const camera = new THREE.PerspectiveCamera(90, 2, 0.1, 100);
    camera.position.z = 5;
    const sun = new THREE.Vector3(-15, 5, -5);

    expect(updateSolarLensFlare(uniforms, sun, camera, 0.5)).toBe(true);
    expect(uniforms.sunNdc.value.x).toBeCloseTo(-0.75);
    expect(uniforms.sunNdc.value.y).toBeCloseTo(0.5);
    expect(uniforms.aspect.value).toBe(2);
    expect(uniforms.intensity.value).toBeCloseTo(0.5);

    expect(updateSolarLensFlare(uniforms, sun, camera, 0)).toBe(false);
    expect(uniforms.intensity.value).toBe(0);
    sun.x = -21;
    expect(updateSolarLensFlare(uniforms, sun, camera, 1)).toBe(false);
    sun.set(0, 0, 6);
    expect(updateSolarLensFlare(uniforms, sun, camera, 1)).toBe(false);
  });

  it("fades the Earth viewer grade to neutral as the planet leaves the stage", () => {
    expect(computeEarthPostProcessMix(0)).toEqual({
      bloom: 0,
      sharpen: 0,
      saturation: 1,
      exposure: 1.03,
    });
    const full = computeEarthPostProcessMix(1);
    expect(full.bloom).toBeCloseTo(1.109);
    expect(full.saturation).toBe(2);
    expect(full.sharpen).toBeCloseTo(0.888);
    expect(full.exposure).toBeCloseTo(0.976);
    expect(computeEarthPostProcessMix(0.5).sharpen).toBeCloseTo(full.sharpen / 2);
  });

  it("preserves Saturn PBR colors/roughness maps and tunes backlit ring scattering", () => {
    const saturn = buildSaturnTestRoot();
    polishLoadedModel(saturn.root, "planetaria", 8);

    expect(saturn.bodyMat.color.r).toBeCloseTo(0.55);
    expect(saturn.bodyMat.color.g).toBeCloseTo(0.55);
    expect(saturn.bodyMat.color.b).toBeCloseTo(0.55);
    expect(saturn.bodyMat.roughness).toBeCloseTo(1.0);
    expect(saturn.bodyMat.side).toBe(THREE.FrontSide);
    expect(saturn.bodyMat.map?.anisotropy).toBe(8);
    expect(saturn.bodyMat.roughnessMap?.anisotropy).toBe(8);
    expect(saturn.bodyMat.specularColorMap?.anisotropy).toBe(8);
    expect(saturn.bodyMat.emissiveMap).toBe(saturn.bodyMat.map);
    expect(saturn.bodyMat.emissiveIntensity).toBeCloseTo(0.065);
    expect(saturn.bodyMesh.castShadow).toBe(true);
    expect(saturn.bodyMesh.receiveShadow).toBe(true);
    expect(saturn.bodyMesh.renderOrder).toBe(1);

    expect(saturn.diskMat.side).toBe(THREE.DoubleSide);
    expect(saturn.diskMat.transparent).toBe(true);
    expect(saturn.diskMat.depthWrite).toBe(false);
    expect(saturn.diskMat.roughness).toBeCloseTo(0.85);
    expect(saturn.diskMesh.castShadow).toBe(false);
    expect(saturn.diskMesh.receiveShadow).toBe(true);
    expect(saturn.diskMesh.renderOrder).toBe(2);

    const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    saturn.diskMat.onBeforeCompile(
      shader as Parameters<THREE.Material["onBeforeCompile"]>[0],
      {} as THREE.WebGLRenderer,
    );
    expect(shader.fragmentShader).toContain("polarisRingBacklight");
    expect(shader.fragmentShader).toContain("polarisRingSun.color * getShadowMask()");
  });

  it("reduces ambient fill at Saturn without changing the lighting of the other views", () => {
    const off = computeSaturnPostProcessMix(0);
    const mid = computeSaturnPostProcessMix(0.5);
    const full = computeSaturnPostProcessMix(1);
    expect(off).toEqual({
      weight: 0,
      environmentScale: 1,
      fillScale: 1,
      bloomStrength: 0,
      sunIntensity: 2.85,
    });
    expect(full.environmentScale).toBeGreaterThan(0);
    expect(full.environmentScale).toBeLessThan(mid.environmentScale);
    expect(full.fillScale).toBeLessThan(mid.fillScale);
    expect(full.bloomStrength).toBeGreaterThan(0);
    expect(mid.bloomStrength).toBeCloseTo(full.bloomStrength / 2);
    expect(full.sunIntensity).toBeLessThan(off.sunIntensity);
  });
});

describe("HDR render-target & shader compilation verification", () => {
  it("probes RGBA16F multisampling and float render-target extensions cleanly", () => {
    const mockRenderer = ({
      isWebGL2,
      maxSamples = 8,
      samples = new Int32Array([8, 4]),
      extensions = [],
    }: {
      isWebGL2: boolean;
      maxSamples?: number;
      samples?: Int32Array;
      extensions?: string[];
    }) => {
      const getInternalformatParameter = vi.fn(() => samples);
      const extSet = new Set(extensions);
      return {
        renderer: {
          capabilities: { isWebGL2, maxSamples },
          extensions: { has: (name: string) => extSet.has(name) },
          getContext: () => ({
            RENDERBUFFER: 0x8d41,
            RGBA16F: 0x881a,
            SAMPLES: 0x80a9,
            getInternalformatParameter: isWebGL2 ? getInternalformatParameter : undefined,
          }),
        } as unknown as THREE.WebGLRenderer,
        getInternalformatParameter,
      };
    };

    const fullMsaa = mockRenderer({
      isWebGL2: true,
      samples: new Int32Array([8, 4]),
      extensions: ["EXT_color_buffer_float"],
    });
    expect(getHdrRenderTargetConfig(fullMsaa.renderer, 4)).toEqual({
      supported: true,
      samples: 4,
    });

    const cappedMsaa = mockRenderer({
      isWebGL2: true,
      maxSamples: 8,
      samples: new Int32Array([2]),
      extensions: ["EXT_color_buffer_half_float"],
    });
    expect(getHdrRenderTargetConfig(cappedMsaa.renderer, 4)).toEqual({
      supported: true,
      samples: 2,
    });

    const noMsaaWithExt = mockRenderer({
      isWebGL2: true,
      samples: new Int32Array(0),
      extensions: ["EXT_color_buffer_half_float"],
    });
    expect(getHdrRenderTargetConfig(noMsaaWithExt.renderer, 4)).toEqual({
      supported: true,
      samples: 0,
    });

    const unsupportedWebgl2 = mockRenderer({
      isWebGL2: true,
      samples: new Int32Array(0),
      extensions: [],
    });
    expect(getHdrRenderTargetConfig(unsupportedWebgl2.renderer, 4)).toEqual({
      supported: false,
      samples: 0,
    });

    const webgl1Supported = mockRenderer({
      isWebGL2: false,
      extensions: ["EXT_color_buffer_half_float"],
    });
    expect(getHdrRenderTargetConfig(webgl1Supported.renderer, 4)).toEqual({
      supported: true,
      samples: 0,
    });
    expect(webgl1Supported.getInternalformatParameter).not.toHaveBeenCalled();

    const webgl1Unsupported = mockRenderer({
      isWebGL2: false,
      extensions: [],
    });
    expect(getHdrRenderTargetConfig(webgl1Unsupported.renderer, 4)).toEqual({
      supported: false,
      samples: 0,
    });
  });

  it("verifies GLSL3 shader capability, compile/link status, and program diagnostics", () => {
    const createShaderMesh = (glslVersion: THREE.GLSLVersion = THREE.GLSL3) => {
      const material = new THREE.ShaderMaterial({
        glslVersion,
        vertexShader: "void main() { gl_Position = vec4(0.0); }",
        fragmentShader: "out vec4 color; void main() { color = vec4(1.0); }",
      });
      return { mesh: new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material), material };
    };

    const createMockCompiler = ({
      isWebGL2 = true,
      linkOk = true,
      runnable = true,
      hasProgram = true,
    }: {
      isWebGL2?: boolean;
      linkOk?: boolean;
      runnable?: boolean;
      hasProgram?: boolean;
    }) => {
      const props = new WeakMap<THREE.Material, Record<string, unknown>>();
      const getUniforms = vi.fn();
      return {
        renderer: {
          capabilities: { isWebGL2 },
          getContext: () => ({
            LINK_STATUS: 0x8b82,
            getProgramParameter: (_program: WebGLProgram, pname: number) =>
              pname === 0x8b82 ? linkOk : false,
          }),
          properties: {
            get: (mat: THREE.Material) => {
              let record = props.get(mat);
              if (!record) {
                record = {};
                props.set(mat, record);
              }
              return record;
            },
          },
          compile: (object: THREE.Object3D) => {
            object.traverse((child) => {
              if (!(child instanceof THREE.Mesh)) return;
              const mat = child.material as THREE.Material;
              const program = hasProgram
                ? {
                    program: {} as WebGLProgram,
                    diagnostics: { runnable },
                    getUniforms,
                  }
                : null;
              props.set(mat, {
                programs: new Map(program ? [["key", program]] : []),
                currentProgram: program,
              });
            });
          },
        } as unknown as THREE.WebGLRenderer,
        getUniforms,
      };
    };

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();

    const glsl3Target = createShaderMesh(THREE.GLSL3);
    const webgl1 = createMockCompiler({ isWebGL2: false });
    expect(verifyShaderProgram(webgl1.renderer, glsl3Target.mesh, scene, camera)).toBe(false);

    const healthy = createMockCompiler({ isWebGL2: true, linkOk: true, runnable: true });
    expect(verifyShaderProgram(healthy.renderer, glsl3Target.mesh, scene, camera)).toBe(true);
    expect(healthy.getUniforms).toHaveBeenCalledTimes(1);

    const badLink = createMockCompiler({ isWebGL2: true, linkOk: false, runnable: true });
    expect(verifyShaderProgram(badLink.renderer, glsl3Target.mesh, scene, camera)).toBe(false);

    const unrunnable = createMockCompiler({ isWebGL2: true, linkOk: true, runnable: false });
    expect(verifyShaderProgram(unrunnable.renderer, glsl3Target.mesh, scene, camera)).toBe(false);

    const missingProgram = createMockCompiler({ isWebGL2: true, hasProgram: false });
    expect(verifyShaderProgram(missingProgram.renderer, glsl3Target.mesh, scene, camera)).toBe(
      false,
    );
  });
});
