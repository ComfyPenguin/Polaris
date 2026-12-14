import { statSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { createEarthEntry, getEarthTextureUrls, loadEarthEntry } from "@/lib/observatory/earth";
import {
  computeModelStats,
  disposeObjectTree,
  setGroupOpacity,
  updateModelSunDirection,
} from "@/lib/observatory/three-stage";

function textures() {
  return {
    surface: new THREE.Texture(),
    roughness: new THREE.Texture(),
    night: new THREE.Texture(),
    clouds: new THREE.Texture(),
    moon: new THREE.Texture(),
  };
}

describe("Earth in the observatory", () => {
  it("builds the normalized Earth, drifting clouds, single-pass atmosphere, and Moon within triangle budgets", () => {
    const desktop = createEarthEntry(textures(), "high", 8);
    const mobile = createEarthEntry(textures(), "mobile", 4);
    const { pivot, spinTarget, advanceCloudRotation } = desktop;

    const earth = spinTarget.getObjectByName("EarthSurface")!;
    const clouds = spinTarget.getObjectByName("cloud_7")!;
    const atmosphere = spinTarget.getObjectByName("Atmosphere")!;
    const moon = spinTarget.getObjectByName("Moon")!;

    const extent = (object: THREE.Object3D) =>
      new THREE.Box3().setFromObject(object, true).getSize(new THREE.Vector3());

    expect(extent(earth).x / 2).toBeCloseTo(3.0774, 2);
    expect(extent(clouds).x / 2).toBeCloseTo(3.118, 2);
    expect(extent(atmosphere).x / 2).toBeCloseTo(3.412, 2);
    expect(extent(moon).x / 2).toBeCloseTo(0.8386, 2);
    expect(moon.position.toArray()).toEqual([0, 0, -15.3871]);

    const highStats = computeModelStats(pivot);
    const mobileStats = computeModelStats(mobile.pivot);
    expect(highStats.instances).toBe(0);
    expect(highStats.meshCount).toBe(4);
    expect(highStats.triangles).toBeLessThan(45_000);
    expect(mobileStats.triangles).toBeLessThan(highStats.triangles);

    const earthQuatBefore = earth.quaternion.clone();
    const moonQuatBefore = moon.quaternion.clone();
    const cloudsQuatBefore = clouds.quaternion.clone();
    advanceCloudRotation?.(1);
    const expectedCloudsQuat = cloudsQuatBefore.multiply(
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.03),
    );
    expect(clouds.quaternion.angleTo(expectedCloudsQuat)).toBeCloseTo(0, 6);
    expect(earth.quaternion.angleTo(earthQuatBefore)).toBeCloseTo(0, 6);
    expect(moon.quaternion.angleTo(moonQuatBefore)).toBeCloseTo(0, 6);

    disposeObjectTree(pivot);
    disposeObjectTree(mobile.pivot);
  });

  it("preserves terminator night lights, ocean roughness RG8 format, cloud offset, opacity fades, and texture disposal", () => {
    const maps = textures();
    const released = vi.fn();
    for (const map of Object.values(maps)) map.addEventListener("dispose", released);

    const { pivot } = createEarthEntry(maps, "high", 8);
    expect(pivot.visible).toBe(false);

    const earth = pivot.getObjectByName("EarthSurface") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshPhysicalMaterial
    >;
    const atmosphere = pivot.getObjectByName("Atmosphere") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.ShaderMaterial
    >;

    expect(maps.surface.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(maps.night.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(maps.clouds.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(maps.moon.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(maps.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(maps.roughness.format).toBe(THREE.RGFormat);
    expect(maps.clouds.offset.x).toBeCloseTo(-0.28, 6);
    expect(maps.clouds.wrapS).toBe(THREE.RepeatWrapping);

    expect(earth.material.emissiveMap).toBe(maps.night);
    expect(earth.material.roughnessMap).toBe(maps.roughness);
    expect(earth.material.userData.sunDirUniform).toBeDefined();

    const sunUniform = atmosphere.material.uniforms.uSunDir as { value: THREE.Vector3 };
    const opacityUniform = atmosphere.material.uniforms.uOpacity as { value: number };
    expect(sunUniform.value).toBeInstanceOf(THREE.Vector3);
    const nextSun = new THREE.Vector3(-0.6, 0.4, -0.7).normalize();
    updateModelSunDirection(pivot, nextSun);
    expect(sunUniform.value.distanceTo(nextSun)).toBeCloseTo(0, 6);

    setGroupOpacity(pivot, 0.5);
    expect(pivot.visible).toBe(true);
    expect(opacityUniform.value).toBeCloseTo(0.5);
    setGroupOpacity(pivot, 0);
    expect(pivot.visible).toBe(false);

    disposeObjectTree(pivot);
    expect(released).toHaveBeenCalledTimes(5);
  });

  it("reserves high-resolution Earth maps for desktop within payload budgets", () => {
    const mobile = getEarthTextureUrls("mobile");
    const high = getEarthTextureUrls("high");
    for (const key of ["surface", "roughness", "night", "clouds", "moon"] as const) {
      expect(high[key]).not.toBe(mobile[key]);
    }
    for (const quality of ["mobile", "high"] as const) {
      const urls = getEarthTextureUrls(quality);
      expect(Object.keys(urls)).toEqual(["surface", "roughness", "night", "clouds", "moon"]);
      const bytes = Object.values(urls).reduce(
        (total, url) => total + statSync(`public${url}`).size,
        0,
      );
      expect(bytes).toBeLessThan((quality === "mobile" ? 250 : 620) * 1024);
    }
  });

  it("keeps Earth's first frame under 60 KiB across display proportions", () => {
    for (const suffix of ["", "-wide", "-tablet", "-mobile"]) {
      expect(statSync(`public/earth${suffix}.webp`).size).toBeLessThan(60 * 1024);
    }
  });

  it("releases loaded textures if any Earth texture fails to load", async () => {
    const released = vi.fn();
    const mock = vi
      .spyOn(THREE.TextureLoader.prototype, "loadAsync")
      .mockImplementation(async (url) => {
        if (url === getEarthTextureUrls("high").clouds) throw new Error("Missing cloud texture");
        const map = new THREE.Texture<HTMLImageElement>();
        map.addEventListener("dispose", released);
        return map;
      });
    try {
      await expect(loadEarthEntry("high", 8)).rejects.toThrow("Missing cloud texture");
      expect(released).toHaveBeenCalledTimes(4);
    } finally {
      mock.mockRestore();
    }
  });
});
