import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import {
  OBSERVATORY_ENV_INTENSITY,
  createSolarDisc,
  createSolarLensFlareShader,
  updateSolarLensFlare,
  applyEarthNightTerminatorShader,
  applyBodyDragRotation,
  buildNormalizedModelGroup,
  computeBlackHolePostProcessMix,
  configureObservatoryRenderer,
  createBlackHoleGradeShader,
  createGargantuaBlackHoleEntry,
  createObservatoryLights,
  computeEarthPostProcessMix,
  computeSaturnPostProcessMix,
  disposeObjectTree,
  polishLoadedModel,
  setGroupOpacity,
  updateModelSunDirection,
  updateObservatorySunLight,
} from "@/lib/observatory/three-stage";

function buildEarthTestRoot(withAlphaFromLuminance: boolean): {
  root: THREE.Group;
  phongMesh: THREE.Mesh;
  cloudMesh: THREE.Mesh;
  atmosMesh: THREE.Mesh;
  phongMat: THREE.MeshStandardMaterial;
  cloudMat: THREE.MeshStandardMaterial;
  atmosMat: THREE.MeshPhysicalMaterial;
} {
  const root = new THREE.Group();
  const geo = new THREE.SphereGeometry(1, 8, 8);

  const phongMat = new THREE.MeshStandardMaterial({ name: "phong1" });
  phongMat.map = new THREE.Texture();
  phongMat.emissiveMap = new THREE.Texture();
  const phongMesh = new THREE.Mesh(geo.clone(), phongMat);

  const cloudMat = new THREE.MeshStandardMaterial({ name: "lambert6" });
  cloudMat.map = new THREE.Texture();
  cloudMat.map.colorSpace = THREE.SRGBColorSpace;
  if (withAlphaFromLuminance) {
    cloudMat.userData.alphaFromLuminance = true;
  }
  const cloudMesh = new THREE.Mesh(geo.clone(), cloudMat);

  const atmosMat = new THREE.MeshPhysicalMaterial({ name: "lambert7" });
  const atmosMesh = new THREE.Mesh(geo, atmosMat);

  root.add(phongMesh, cloudMesh, atmosMesh);
  return { root, phongMesh, cloudMesh, atmosMesh, phongMat, cloudMat, atmosMat };
}

function buildSaturnTestRoot(): {
  root: THREE.Group;
  bodyMat: THREE.MeshPhysicalMaterial;
  diskMat: THREE.MeshStandardMaterial;
  rockMat: THREE.MeshStandardMaterial;
  rocksInstanced: THREE.InstancedMesh;
} {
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
  const diskMesh = new THREE.Mesh(geo.clone(), diskMat);

  const rockMat = new THREE.MeshStandardMaterial({
    name: "saturn2_A",
    color: new THREE.Color(1, 1, 1),
    roughness: 0.78,
    vertexColors: true,
  });
  const rocksInstanced = new THREE.InstancedMesh(geo, rockMat, 2);
  rocksInstanced.frustumCulled = true;

  root.add(bodyMesh, diskMesh, rocksInstanced);
  return { root, bodyMat, diskMat, rockMat, rocksInstanced };
}

describe("Observatory shared Three.js stage", () => {
  it("exports calibrated environment intensity", () => {
    expect(OBSERVATORY_ENV_INTENSITY).toBe(0.14);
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
    expect(lights.bhCoreLight).toBeInstanceOf(THREE.PointLight);
    expect(lights.bhCoreLight.intensity).toBe(0);
    expect(lights.bhCoreLight.decay).toBe(0);
    expect(scene.children).toContain(lights.keyLight.target);
    expect(scene.children).toContain(lights.bhCoreLight);

    const sunDir = new THREE.Vector3(-0.6, 0.4, 0.3).normalize();
    const targetPos = new THREE.Vector3(2.4, -1.6, 0);
    updateObservatorySunLight(lights, sunDir, targetPos);
    expect(lights.keyLight.target.position.x).toBeCloseTo(2.4, 5);
    expect(lights.keyLight.target.position.y).toBeCloseTo(-1.6, 5);
    expect(lights.keyLight.position.x).toBeLessThan(targetPos.x);
    expect(lights.keyLight.position.y).toBeGreaterThan(targetPos.y);
  });

  it("tunes earth atmosphere, attaches night terminator shader, and derives alphaMap only when marked", () => {
    const earthWithFlag = buildEarthTestRoot(true);
    polishLoadedModel(earthWithFlag.root, "earth", null, 8);

    expect(earthWithFlag.atmosMesh.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect(earthWithFlag.cloudMat.alphaMap).not.toBeNull();
    expect(earthWithFlag.cloudMat.alphaMap).not.toBe(earthWithFlag.cloudMat.map);
    expect(earthWithFlag.cloudMat.alphaMap?.colorSpace).toBe(THREE.NoColorSpace);
    expect(earthWithFlag.cloudMat.alphaMap?.anisotropy).toBe(8);
    expect(earthWithFlag.phongMat.userData.sunDirUniform).toBeDefined();
    expect(earthWithFlag.phongMat.customProgramCacheKey?.()).toBe(
      "polaris-earth-night-terminator-v1",
    );

    const nextSunDir = new THREE.Vector3(-0.7, 0.5, 0.25).normalize();
    updateModelSunDirection(earthWithFlag.root, nextSunDir);
    const phongUniform = earthWithFlag.phongMat.userData.sunDirUniform as { value: THREE.Vector3 };
    const atmosUniform = (earthWithFlag.atmosMesh.material as THREE.ShaderMaterial).uniforms
      .uSunDir as { value: THREE.Vector3 };
    expect(phongUniform.value.x).toBeCloseTo(nextSunDir.x, 5);
    expect(atmosUniform.value.y).toBeCloseTo(nextSunDir.y, 5);

    const earthWithoutFlag = buildEarthTestRoot(false);
    polishLoadedModel(earthWithoutFlag.root, "earth", null, 8);
    expect(earthWithoutFlag.cloudMat.alphaMap).toBeNull();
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
  });

  it("renders the solar halo with inverse-power-law optical scattering and straight-line diffraction instead of polar starburst wedges", () => {
    const sun = createSolarDisc();
    const frag = sun.material.fragmentShader;

    // Avoid polar cos(N * angle) starburst wedges that fan out into artificial spikes
    expect(frag).not.toContain("atan(");
    expect(frag).not.toMatch(/cos\(\s*\d+\.?\s*\*\s*\(?\s*angle/);

    // Use physically-based straight-line perpendicular diffraction and optical aureole falloff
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

  it("composites the Our Only Home clouds and glow layers above the textured surface", () => {
    const root = new THREE.Group();
    const layers = ["Planet", "Planet.001", "Atmosphere_Inner_Glow.007", "Atmosphere.002"].map(
      (name) => {
        const mesh = new THREE.Mesh(
          new THREE.SphereGeometry(),
          new THREE.MeshStandardMaterial({ name }),
        );
        root.add(mesh);
        return mesh;
      },
    );
    layers[3]!.material.alphaTest = 0.057;
    polishLoadedModel(root, "earth", null, 1);
    const oceanShader = {
      uniforms: {},
      vertexShader: "#include <common>\n#include <beginnormal_vertex>",
      fragmentShader: "#include <roughnessmap_fragment>\n#include <emissivemap_fragment>",
    };
    layers[0]!.material.onBeforeCompile(
      oceanShader as Parameters<THREE.Material["onBeforeCompile"]>[0],
      {} as THREE.WebGLRenderer,
    );
    expect(oceanShader.fragmentShader).toContain("roughnessFactor = max(roughnessFactor, 0.32)");
    expect(oceanShader.fragmentShader).toContain("polarisNightMask");
    expect(layers[0]!.material.transparent).toBe(false);
    for (const [index, layer] of layers.slice(1).entries()) {
      expect(layer.material.blending).toBe(THREE.AdditiveBlending);
      expect(layer.material.transparent).toBe(true);
      expect(layer.material.depthWrite).toBe(false);
      expect(layer.renderOrder).toBeGreaterThan(layers[index]!.renderOrder);
    }
    expect(layers[3]!.material.alphaTest).toBe(0);
    expect(layers[3]!.material.opacity).toBeCloseTo(0.715);
  });

  it("keeps Saturn on its poles when the pointer moves vertically or diagonally", () => {
    const initial = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.36, -0.44, -0.28));
    const axis = new THREE.Vector3(0, 1, 0);
    const yaw = new THREE.Quaternion().setFromAxisAngle(axis, 0.6);
    const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);
    const orientation = initial.clone();

    applyBodyDragRotation("planetaria", orientation, new THREE.Quaternion(), pitch);
    expect(orientation.angleTo(initial)).toBeCloseTo(0);
    applyBodyDragRotation("planetaria", orientation, yaw, pitch);
    expect(orientation.angleTo(initial.clone().multiply(yaw))).toBeCloseTo(0);
    expect(
      axis.clone().applyQuaternion(orientation).angleTo(axis.applyQuaternion(initial)),
    ).toBeCloseTo(0);
  });

  it("keeps Earth's poles fixed during vertical, horizontal and diagonal drags", () => {
    const initial = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.16, 0.45, 0.1));
    const north = new THREE.Vector3(0, 1, 0);
    const yaw = new THREE.Quaternion().setFromAxisAngle(north, 0.7);
    const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);
    const orientation = initial.clone();
    applyBodyDragRotation("earth", orientation, new THREE.Quaternion(), pitch);
    expect(orientation.angleTo(initial)).toBeCloseTo(0);
    applyBodyDragRotation("earth", orientation, yaw, pitch);
    expect(orientation.angleTo(initial.clone().multiply(yaw))).toBeCloseTo(0);
    applyBodyDragRotation("earth", orientation, yaw, new THREE.Quaternion());
    expect(
      north.clone().applyQuaternion(orientation).distanceTo(north.clone().applyQuaternion(initial)),
    ).toBeCloseTo(0);
  });

  it("keeps the black hole on its natural axis when the pointer moves vertically or diagonally", () => {
    const initial = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.055, 0, -0.32));
    const axis = new THREE.Vector3(0, 1, 0);
    const yaw = new THREE.Quaternion().setFromAxisAngle(axis, 0.6);
    const pitch = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);
    const orientation = initial.clone();

    applyBodyDragRotation("black-hole", orientation, new THREE.Quaternion(), pitch);
    expect(orientation.angleTo(initial)).toBeCloseTo(0);
    applyBodyDragRotation("black-hole", orientation, yaw, pitch);
    expect(orientation.angleTo(initial.clone().multiply(yaw))).toBeCloseTo(0);
    expect(
      axis.clone().applyQuaternion(orientation).angleTo(axis.applyQuaternion(initial)),
    ).toBeCloseTo(0);
  });

  it("drifts the cloud shell eastward relative to Earth without moving its surface or Moon", () => {
    const root = new THREE.Group();
    const surface = new THREE.Mesh(new THREE.SphereGeometry(1));
    surface.name = "EarthSurface";
    const clouds = new THREE.Group();
    clouds.name = "cloud_7";
    clouds.scale.setScalar(1.013);
    clouds.rotation.y = -2.97;
    const moon = new THREE.Group();
    root.add(surface, clouds, moon);
    const entry = buildNormalizedModelGroup(root, "earth", null, 1);
    const initialOrientation = clouds.quaternion.clone();
    entry.advanceCloudRotation?.(0);
    expect(clouds.quaternion.equals(initialOrientation)).toBe(true);
    entry.advanceCloudRotation?.(1);
    const expected = initialOrientation.multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.03),
    );
    expect(clouds.quaternion.angleTo(expected)).toBeCloseTo(0, 6);
    expect(clouds.scale.x).toBe(1.013);
    expect(surface.rotation.y).toBe(0);
    expect(moon.rotation.y).toBe(0);
  });

  it("frames the Earth surface independently of the Moon's distance", () => {
    const root = new THREE.Group();
    const earth = new THREE.Mesh(new THREE.SphereGeometry(10));
    earth.name = "EarthSurface";
    const moon = new THREE.Mesh(new THREE.SphereGeometry(2.7));
    moon.position.z = -50;
    root.add(earth, moon);
    const { pivot } = buildNormalizedModelGroup(root, "earth", null, 1);
    pivot.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(earth);
    expect(bounds.getCenter(new THREE.Vector3()).length()).toBeCloseTo(0);
    expect(bounds.getSize(new THREE.Vector3()).x).toBeCloseTo(6.4);
  });

  it("anchors black-hole spin pivot directly on its singularity center ignoring distant planets", () => {
    const root = new THREE.Group();
    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(2, 5, 12),
      new THREE.MeshBasicMaterial(),
    );
    ringMesh.name = "black hole_ring_ring_0";

    const centerMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 8, 8),
      new THREE.MeshBasicMaterial(),
    );
    centerMesh.name = "black hole_black hole center_0";
    centerMesh.position.set(10, 4, -2);

    const farPlanet = new THREE.Mesh(
      new THREE.SphereGeometry(0.3, 8, 8),
      new THREE.MeshBasicMaterial(),
    );
    farPlanet.name = "Planet_Planet_0";
    farPlanet.position.set(500, 120, 400);

    root.add(ringMesh, centerMesh, farPlanet);

    const entry = buildNormalizedModelGroup(root, "black-hole", null, 4);
    entry.pivot.visible = true;
    entry.pivot.updateMatrixWorld(true);

    const worldCenter = new THREE.Box3().setFromObject(centerMesh).getCenter(new THREE.Vector3());
    expect(worldCenter.x).toBeCloseTo(0, 4);
    expect(worldCenter.y).toBeCloseTo(0, 4);
    expect(worldCenter.z).toBeCloseTo(0, 4);

    // Apply standalone helper directly as well
    const customMat = new THREE.MeshStandardMaterial({ name: "custom" });
    applyEarthNightTerminatorShader(customMat, new THREE.Vector3(1, 0, 0));
    expect(customMat.userData.sunDirUniform).toBeDefined();
  });

  it("restores FrontSide on inward-wound black-hole lensing shells, keeps obsidian center, and hides zero-alpha distortion shell", () => {
    const bhRoot = new THREE.Group();
    const geo = new THREE.SphereGeometry(1, 8, 8);

    const outsideMat = new THREE.MeshStandardMaterial({
      name: "black_hole_blackoutside",
      side: THREE.DoubleSide,
    });
    const light1Mat = new THREE.MeshStandardMaterial({
      name: "black_hole_light1",
      side: THREE.DoubleSide,
    });
    const light2Mat = new THREE.MeshStandardMaterial({
      name: "black_hole_light2",
      side: THREE.DoubleSide,
    });
    const light3Mat = new THREE.MeshStandardMaterial({
      name: "black_hole_light3",
      side: THREE.DoubleSide,
    });
    const centerMat = new THREE.MeshStandardMaterial({
      name: "black_hole_center",
      transparent: true,
      opacity: 0.888,
    });
    const distortMat = new THREE.MeshStandardMaterial({
      name: "black_hole_distortion",
      transparent: true,
      opacity: 0,
    });

    const outsideMesh = new THREE.Mesh(geo.clone(), outsideMat);
    const light1Mesh = new THREE.Mesh(geo.clone(), light1Mat);
    const light2Mesh = new THREE.Mesh(geo.clone(), light2Mat);
    const light3Mesh = new THREE.Mesh(geo.clone(), light3Mat);
    const centerMesh = new THREE.Mesh(geo.clone(), centerMat);
    const distortMesh = new THREE.Mesh(geo, distortMat);
    bhRoot.add(outsideMesh, light1Mesh, light2Mesh, light3Mesh, centerMesh, distortMesh);

    polishLoadedModel(bhRoot, "black-hole", null, 4);

    expect(outsideMat.side).toBe(THREE.FrontSide);
    expect(light1Mat.side).toBe(THREE.FrontSide);
    expect(light2Mat.side).toBe(THREE.FrontSide);
    expect(light3Mat.side).toBe(THREE.FrontSide);
    expect(centerMat.side).toBe(THREE.FrontSide);
    expect(centerMat.opacity).toBe(1);
    expect(centerMat.transparent).toBe(false);
    expect(centerMat.depthWrite).toBe(true);
    expect(centerMat.color.r).toBe(0);
    expect(centerMat.metalness).toBe(1);
    expect(centerMat.envMapIntensity).toBe(0);
    expect(distortMesh.visible).toBe(false);
  });

  it("hides the orbiting planet mesh in the black-hole scene without affecting Earth's Planet surface", () => {
    const bhRoot = new THREE.Group();
    const geo = new THREE.SphereGeometry(0.5, 8, 8);
    const planetByMat = new THREE.Mesh(
      geo.clone(),
      new THREE.MeshStandardMaterial({ name: "Planet" }),
    );
    const planetByName = new THREE.Mesh(
      geo.clone(),
      new THREE.MeshStandardMaterial({ name: "other" }),
    );
    planetByName.name = "Planet_Planet_0";
    bhRoot.add(planetByMat, planetByName);

    polishLoadedModel(bhRoot, "black-hole", null, 4);

    expect(planetByMat.visible).toBe(false);
    expect(planetByName.visible).toBe(false);

    const earthRoot = new THREE.Group();
    const earthSurface = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: "Planet" }));
    earthRoot.add(earthSurface);
    polishLoadedModel(earthRoot, "earth", null, 4);
    expect(earthSurface.visible).toBe(true);
  });

  it("keeps Saturn's ring plane steady as the planet rotates in close orbit", () => {
    const source = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(1, 2), new THREE.MeshStandardMaterial());
    ring.name = "Saturn2_B_saturn2_B_0";
    ring.rotation.set(-1.1, 0.3, 0.6);
    source.add(ring);

    const { spinTarget } = buildNormalizedModelGroup(source, "planetaria", null, 4);
    const ringNormal = () =>
      new THREE.Vector3(0, 0, 1).applyQuaternion(ring.getWorldQuaternion(new THREE.Quaternion()));
    const initialNormal = ringNormal();
    spinTarget.rotateY(1.0);

    expect(ringNormal().angleTo(initialNormal)).toBeCloseTo(0);
  });

  it("keeps the black hole's accretion disk plane steady as it rotates around its natural axis", () => {
    const source = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(1, 2), new THREE.MeshStandardMaterial());
    ring.name = "black hole_ring_ring_0";
    ring.rotation.set(-1.1, 0.3, 0.6);
    const center = new THREE.Mesh(
      new THREE.SphereGeometry(0.5, 8, 8),
      new THREE.MeshBasicMaterial(),
    );
    center.name = "black hole_black hole center_0";
    source.add(ring, center);

    const { pivot, spinTarget } = buildNormalizedModelGroup(source, "black-hole", null, 4);
    const ringNormal = () => {
      pivot.updateMatrixWorld(true);
      return new THREE.Vector3(0, 0, 1).applyQuaternion(
        ring.getWorldQuaternion(new THREE.Quaternion()),
      );
    };
    const initialNormal = ringNormal();
    expect(initialNormal.angleTo(new THREE.Vector3(0, 1, 0))).toBeCloseTo(0, 5);
    spinTarget.rotateY(1.0);

    expect(ringNormal().angleTo(initialNormal)).toBeCloseTo(0, 5);
  });

  it("lifts the moons' shadows while preserving the Saturn model's orbital motion and scale", () => {
    const source = new THREE.Group();
    const ring = new THREE.Mesh(new THREE.RingGeometry(1, 4.55));
    ring.name = "Saturn2_B_saturn2_B_0";
    ring.rotation.x = -Math.PI / 2;
    const mimas = new THREE.Mesh(
      new THREE.SphereGeometry(0.025),
      new THREE.MeshStandardMaterial({ name: "Mimas", map: new THREE.Texture() }),
    );
    mimas.name = "Mimas";
    mimas.position.set(6, -0.1, 0);
    const enceladus = new THREE.Mesh(
      new THREE.SphereGeometry(0.03),
      new THREE.MeshStandardMaterial({ name: "Enceladus", map: new THREE.Texture() }),
    );
    enceladus.name = "Enceladus";
    enceladus.position.set(8, 0, 0);
    source.add(ring, mimas, enceladus);

    const { spinTarget } = buildNormalizedModelGroup(source, "planetaria", null, 4);

    expect(mimas.position.toArray()).toEqual([6, -0.1, 0]);
    expect(enceladus.position.toArray()).toEqual([8, 0, 0]);
    const moonPositions = [mimas, enceladus].map((moon) =>
      moon.getWorldPosition(new THREE.Vector3()),
    );
    spinTarget.rotateY(1);

    for (const [index, moon] of [mimas, enceladus].entries()) {
      expect(moon.parent).toBe(source);
      expect(moon.scale.toArray()).toEqual([1, 1, 1]);
      const position = moon.getWorldPosition(new THREE.Vector3());
      const previousPosition = moonPositions[index]!;
      expect(position.length()).toBeCloseTo(previousPosition.length());
      expect(position.distanceTo(previousPosition)).toBeGreaterThan(0);
      expect(moon.material.emissiveMap).toBe(moon.material.map);
      expect(moon.material.emissiveIntensity).toBeGreaterThan(0);
      expect(moon.material.emissiveIntensity).toBeLessThan(0.1);
    }
  });

  it("preserves Saturn GLB PBR colors/roughness maps and tunes instanced ring meshes", () => {
    const saturn = buildSaturnTestRoot();
    const rockLocation = new THREE.Matrix4().makeTranslation(3, 0, 0);
    saturn.rocksInstanced.setMatrixAt(0, rockLocation);
    polishLoadedModel(saturn.root, "planetaria", null, 8);

    expect(saturn.bodyMat.color.r).toBeCloseTo(0.55);
    expect(saturn.bodyMat.color.g).toBeCloseTo(0.55);
    expect(saturn.bodyMat.color.b).toBeCloseTo(0.55);
    expect(saturn.bodyMat.roughness).toBeCloseTo(1.0);
    expect(saturn.bodyMat.side).toBe(THREE.FrontSide);
    expect(saturn.bodyMat.map?.anisotropy).toBe(8);
    expect(saturn.bodyMat.roughnessMap?.anisotropy).toBe(8);
    expect(saturn.bodyMat.specularColorMap?.anisotropy).toBe(8);
    expect(saturn.bodyMat.emissiveMap).toBe(saturn.bodyMat.map);
    expect(saturn.bodyMat.emissiveIntensity).toBeGreaterThan(0);
    expect(saturn.bodyMat.emissiveIntensity).toBeLessThan(0.1);

    expect(saturn.diskMat.side).toBe(THREE.DoubleSide);
    expect(saturn.diskMat.transparent).toBe(true);
    expect(saturn.diskMat.depthWrite).toBe(false);
    expect(saturn.diskMat.roughness).toBeCloseTo(0.85);

    expect(saturn.rocksInstanced.frustumCulled).toBe(false);
    expect(saturn.rockMat.vertexColors).toBe(false);
    saturn.rocksInstanced.geometry.computeBoundingSphere();
    expect(saturn.rocksInstanced.geometry.boundingSphere!.radius).toBeCloseTo(Math.sqrt(3) / 2);
    const matrix = new THREE.Matrix4();
    saturn.rocksInstanced.getMatrixAt(0, matrix);
    expect(matrix.equals(rockLocation)).toBe(true);
    expect(saturn.rockMat.emissive.getHex()).toBe(0);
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

  it("lets backlit Saturn rings scatter sunlight within the limits of the planet's shadow", () => {
    const root = new THREE.Group();
    const ringMaterial = new THREE.MeshStandardMaterial({ name: "saturn2_B", transparent: true });
    const ring = new THREE.Mesh(new THREE.RingGeometry(), ringMaterial);
    root.add(ring);
    polishLoadedModel(root, "planetaria", null, 8);

    const shader = { fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    ringMaterial.onBeforeCompile(
      shader as Parameters<THREE.Material["onBeforeCompile"]>[0],
      {} as THREE.WebGLRenderer,
    );

    expect(ring.receiveShadow).toBe(true);
    expect(shader.fragmentShader).toContain("polarisRingBacklight");
    expect(shader.fragmentShader).toContain("polarisRingSun.color * getShadowMask()");
  });

  it("gives sunlit Saturn ring rocks icy specular glints while keeping shadowed rocks dark", () => {
    const saturn = buildSaturnTestRoot();
    polishLoadedModel(saturn.root, "planetaria", null, 8);

    expect(saturn.rocksInstanced.receiveShadow).toBe(true);
    expect(saturn.rockMat.roughness).toBeLessThan(0.4);
    expect(saturn.rockMat.emissive.getHex()).toBe(0);
    expect(saturn.rockMat.customProgramCacheKey?.()).toBe("polaris-saturn-ring-rocks-glint-v1");

    const shader = {
      vertexShader: THREE.ShaderLib.standard.vertexShader,
      fragmentShader: THREE.ShaderLib.standard.fragmentShader,
    };
    saturn.rockMat.onBeforeCompile(
      shader as Parameters<THREE.Material["onBeforeCompile"]>[0],
      {} as THREE.WebGLRenderer,
    );

    expect(shader.vertexShader).toContain("vPolarisRockFacetView");
    expect(shader.vertexShader).toContain("instanceMatrix[3].xyz");
    expect(shader.fragmentShader).toContain("#include <shadowmask_pars_fragment>");
    expect(shader.fragmentShader).toContain("polarisRockSun.color * getShadowMask()");
    expect(shader.fragmentShader).toContain("reflectedLight.directSpecular +=");
    expect(shader.fragmentShader).toContain("polarisRockSparkle");
  });

  it("computes zero-impact Black Hole post-processing mix at alpha 0 and scales smoothly to 1", () => {
    for (const zero of [0, -0.5, Number.NaN]) {
      expect(computeBlackHolePostProcessMix(zero)).toEqual({
        envIntensity: OBSERVATORY_ENV_INTENSITY,
        exposure: 1.03,
        bloomStrength: 0,
        coreLightIntensity: 0,
        gradeIntensity: 0,
      });
    }

    const full = computeBlackHolePostProcessMix(1);
    expect(full.envIntensity).toBeGreaterThanOrEqual(0.55);
    expect(full.envIntensity).toBeLessThanOrEqual(0.95);
    expect(full.exposure).toBeGreaterThanOrEqual(1.05);
    expect(full.exposure).toBeLessThanOrEqual(1.12);
    expect(full.bloomStrength).toBeGreaterThanOrEqual(0.35);
    expect(full.bloomStrength).toBeLessThanOrEqual(0.65);
    expect(full.coreLightIntensity).toBeGreaterThanOrEqual(1.2);
    expect(full.coreLightIntensity).toBeLessThanOrEqual(2.2);
    expect(full.gradeIntensity).toBe(1);
    expect(computeBlackHolePostProcessMix(1.5)).toEqual(full);

    const mid = computeBlackHolePostProcessMix(0.5);
    expect(mid.gradeIntensity).toBeCloseTo(0.5, 5);
    expect(mid.bloomStrength).toBeGreaterThan(0);
    expect(mid.bloomStrength).toBeLessThan(full.bloomStrength);
    expect(mid.envIntensity).toBeGreaterThan(OBSERVATORY_ENV_INTENSITY);
    expect(mid.envIntensity).toBeLessThan(full.envIntensity);

    const gradeShader = createBlackHoleGradeShader();
    expect(gradeShader.uniforms.tDiffuse).toBeDefined();
    expect(gradeShader.uniforms.uIntensity.value).toBe(0);
    expect(gradeShader.vertexShader.length).toBeGreaterThan(20);
    expect(gradeShader.fragmentShader).toContain("blackProtect");
  });

  it("tunes Black Hole original spec-gloss and optimized materials with bump, warm glow, and opaque singularity", () => {
    const originalBhRoot = new THREE.Group();
    const geo = new THREE.BoxGeometry(1, 1, 1);

    const origOutsideMat = new THREE.MeshPhysicalMaterial({
      name: "black_hole_blackoutside",
      side: THREE.DoubleSide,
      metalness: 0.3,
    });
    const origRingMat = new THREE.MeshPhysicalMaterial({
      name: "ring",
      color: new THREE.Color(0.5, 0.5, 0.5),
      roughness: 1.0,
    });
    origRingMat.map = new THREE.Texture();
    origRingMat.roughnessMap = new THREE.Texture();
    const origRingMesh = new THREE.Mesh(geo.clone(), origRingMat);

    const origRing2Mat = new THREE.MeshPhysicalMaterial({
      name: "ring2",
      color: new THREE.Color(0.5, 0.5, 0.5),
      roughness: 1.0,
      opacity: 0.2,
      transparent: true,
    });
    origRing2Mat.map = new THREE.Texture();
    origRing2Mat.specularColorMap = new THREE.Texture();
    const origRing2Mesh = new THREE.Mesh(geo.clone(), origRing2Mat);

    const origLight1Mat = new THREE.MeshPhysicalMaterial({
      name: "black_hole_light1",
      side: THREE.DoubleSide,
      emissiveIntensity: 2,
    });
    origLight1Mat.emissiveMap = new THREE.Texture();
    const origLight2Mat = new THREE.MeshPhysicalMaterial({
      name: "black_hole_light2",
      side: THREE.DoubleSide,
      emissiveIntensity: 1,
    });
    origLight2Mat.emissiveMap = new THREE.Texture();
    const origLight3Mat = new THREE.MeshPhysicalMaterial({
      name: "black_hole_light3",
      side: THREE.DoubleSide,
      emissiveIntensity: 0.2,
    });
    origLight3Mat.emissiveMap = new THREE.Texture();

    const origCenterMat = new THREE.MeshPhysicalMaterial({
      name: "black_hole_center",
      transparent: true,
      opacity: 0.888,
    });
    const origCenterMesh = new THREE.Mesh(geo.clone(), origCenterMat);
    const origDistortMesh = new THREE.Mesh(
      geo.clone(),
      new THREE.MeshPhysicalMaterial({ name: "black_hole_distortion" }),
    );

    originalBhRoot.add(
      new THREE.Mesh(geo.clone(), origOutsideMat),
      origRingMesh,
      origRing2Mesh,
      new THREE.Mesh(geo.clone(), origLight1Mat),
      new THREE.Mesh(geo.clone(), origLight2Mat),
      new THREE.Mesh(geo.clone(), origLight3Mat),
      origCenterMesh,
      origDistortMesh,
    );

    polishLoadedModel(originalBhRoot, "black-hole", null, 4);

    expect(origRingMat.side).toBe(THREE.DoubleSide);
    expect(origRingMat.transparent).toBe(true);
    expect(origRingMat.depthWrite).toBe(false);
    expect(origRingMat.bumpMap).toBe(origRingMat.map);
    expect(origRingMat.bumpScale).toBeGreaterThan(0);
    expect(origRingMat.emissiveMap).toBeNull();
    expect(origRingMesh.renderOrder).toBe(2);

    expect(origRing2Mat.side).toBe(THREE.FrontSide);
    expect(origRing2Mat.transparent).toBe(true);
    expect(origRing2Mat.depthWrite).toBe(false);
    expect(origRing2Mat.opacity).toBeCloseTo(0.2, 5);
    expect(origRing2Mat.bumpMap).toBe(origRing2Mat.specularColorMap);
    expect(origRing2Mat.emissiveMap).toBeNull();
    expect(origRing2Mesh.renderOrder).toBe(2);

    expect(origLight1Mat.side).toBe(THREE.FrontSide);
    expect(origLight1Mat.emissiveIntensity).toBeGreaterThanOrEqual(1.5);
    expect(origLight1Mat.emissiveIntensity).toBeLessThanOrEqual(2.4);
    expect(origLight1Mat.emissive.r).toBeGreaterThan(origLight1Mat.emissive.g);
    expect(origLight1Mat.emissive.g).toBeGreaterThan(origLight1Mat.emissive.b);

    expect(origLight2Mat.side).toBe(THREE.FrontSide);
    expect(origLight2Mat.emissiveIntensity).toBeGreaterThanOrEqual(0.9);
    expect(origLight2Mat.emissiveIntensity).toBeLessThanOrEqual(1.5);
    expect(origLight2Mat.emissive.r).toBeGreaterThan(origLight2Mat.emissive.g);
    expect(origLight2Mat.emissive.g).toBeGreaterThan(origLight2Mat.emissive.b);

    expect(origLight3Mat.side).toBe(THREE.FrontSide);
    expect(origLight3Mat.color.r).toBeGreaterThan(origLight3Mat.color.g);
    expect(origLight3Mat.color.g).toBeGreaterThan(origLight3Mat.color.b);
    expect(origLight3Mat.emissive.r).toBeGreaterThan(origLight3Mat.emissive.g);
    expect(origLight3Mat.emissive.g).toBeGreaterThan(origLight3Mat.emissive.b);
    expect(origLight3Mat.emissiveIntensity).toBeGreaterThanOrEqual(0.4);
    expect(origLight3Mat.emissiveIntensity).toBeLessThanOrEqual(0.8);

    expect(origOutsideMat.side).toBe(THREE.FrontSide);
    expect(origOutsideMat.metalness).toBe(0);

    expect(origCenterMesh.renderOrder).toBe(1);
    expect(origCenterMat.side).toBe(THREE.FrontSide);
    expect(origCenterMat.color.r).toBe(0);
    expect(origCenterMat.metalness).toBe(1);
    expect(origCenterMat.envMapIntensity).toBe(0);
    expect(origCenterMat.transparent).toBe(false);
    expect(origCenterMat.opacity).toBe(1);
    expect(origCenterMat.depthWrite).toBe(true);
    expect(origDistortMesh.visible).toBe(false);

    // Optimized black-hole fallback case (StandardMaterial without roughnessMap/ring2 map)
    const optBhRoot = new THREE.Group();
    const optRingMat = new THREE.MeshStandardMaterial({ name: "ring" });
    optRingMat.map = new THREE.Texture();
    const optRing2Mat = new THREE.MeshStandardMaterial({ name: "ring2" });
    const optLight2Mat = new THREE.MeshStandardMaterial({
      name: "black_hole_light2",
      emissiveIntensity: 0.6,
    });
    optLight2Mat.emissiveMap = new THREE.Texture();
    optBhRoot.add(
      new THREE.Mesh(geo.clone(), optRingMat),
      new THREE.Mesh(geo.clone(), optRing2Mat),
      new THREE.Mesh(geo, optLight2Mat),
    );

    polishLoadedModel(optBhRoot, "black-hole", null, 4);

    expect(optRingMat.bumpMap).toBe(optRingMat.map);
    expect(optRingMat.emissiveMap).toBeNull();
    expect(optRingMat.roughness).toBeCloseTo(0.72, 5);
    expect(optRingMat.color.r).toBeGreaterThan(optRingMat.color.b);
    expect(optRing2Mat.side).toBe(THREE.FrontSide);
    expect(optRing2Mat.opacity).toBeCloseTo(0.28, 5);
    expect(optRing2Mat.color.r).toBeGreaterThan(optRing2Mat.color.g);
    expect(optRing2Mat.color.g).toBeGreaterThan(optRing2Mat.color.b);
    expect(optRing2Mat.emissive.getHex()).toBe(0);
    expect(optLight2Mat.emissiveIntensity).toBeCloseTo(1.15, 5);
  });

  it("builds a procedural Gargantua gravitational-lensing black hole entry with opacity fading, locked spin sync, and mobile step budget", () => {
    const high = createGargantuaBlackHoleEntry("high");
    const mobile = createGargantuaBlackHoleEntry("mobile");

    expect(high.pivot.visible).toBe(false);
    expect(high.spinTarget.parent).toBe(high.pivot);
    expect(high.updateShaderUniforms).toBeDefined();

    let highMesh: THREE.Mesh | undefined;
    high.spinTarget.traverse((child) => {
      if (child instanceof THREE.Mesh && !highMesh) highMesh = child;
    });
    let mobileMesh: THREE.Mesh | undefined;
    mobile.spinTarget.traverse((child) => {
      if (child instanceof THREE.Mesh && !mobileMesh) mobileMesh = child;
    });

    expect(highMesh).toBeDefined();
    expect(mobileMesh).toBeDefined();
    expect(highMesh!.frustumCulled).toBe(false);
    expect(highMesh!.material).toBeInstanceOf(THREE.ShaderMaterial);
    expect(mobileMesh!.material).toBeInstanceOf(THREE.ShaderMaterial);

    const highMat = highMesh!.material as THREE.ShaderMaterial;
    const mobileMat = mobileMesh!.material as THREE.ShaderMaterial;
    expect(highMat.depthTest).toBe(false);
    expect(highMat.depthWrite).toBe(false);
    expect(highMat.transparent).toBe(true);
    expect(highMat.premultipliedAlpha).toBe(true);

    for (const key of [
      "uOpacity",
      "uTime",
      "uCameraPos",
      "uInvProjection",
      "uCameraWorldMatrix",
      "uBlackHolePos",
      "uBlackHoleScale",
      "uInvSpinMatrix",
      "uMaxSteps",
    ]) {
      expect(highMat.uniforms[key]).toBeDefined();
    }

    expect(mobileMat.uniforms.uMaxSteps!.value).toBeLessThan(highMat.uniforms.uMaxSteps!.value);

    setGroupOpacity(high.pivot, 0.5);
    expect(high.pivot.visible).toBe(true);
    expect(highMat.uniforms.uOpacity!.value).toBeCloseTo(0.5, 6);

    setGroupOpacity(high.pivot, 0);
    expect(high.pivot.visible).toBe(false);

    high.pivot.position.set(-1.1, 0.06, 0);
    high.pivot.scale.setScalar(0.94);
    high.spinTarget.quaternion.setFromEuler(new THREE.Euler(0.11, 0.5, -0.34));
    const tiltedAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(high.spinTarget.quaternion);

    const camera = new THREE.PerspectiveCamera(44, 16 / 9, 0.1, 240);
    camera.position.set(0, 0, 1.9);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();

    high.updateShaderUniforms?.(camera, 2.5);

    expect((highMat.uniforms.uBlackHolePos!.value as THREE.Vector3).toArray()).toEqual([
      -1.1, 0.06, 0,
    ]);
    expect(highMat.uniforms.uBlackHoleScale!.value).toBeCloseTo(0.94, 6);
    expect((highMat.uniforms.uCameraPos!.value as THREE.Vector3).z).toBeCloseTo(1.9, 6);
    expect(highMat.uniforms.uTime!.value).toBeCloseTo(2.5, 6);

    const recoveredAxis = tiltedAxis
      .clone()
      .applyMatrix3(highMat.uniforms.uInvSpinMatrix!.value as THREE.Matrix3);
    expect(recoveredAxis.distanceTo(new THREE.Vector3(0, 1, 0))).toBeCloseTo(0, 5);

    disposeObjectTree(high.pivot);
    disposeObjectTree(mobile.pivot);
  });
});
