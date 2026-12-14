import { statSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { createSaturnEntry, getSaturnTextureUrls, loadSaturnEntry } from "@/lib/observatory/saturn";
import {
  computeModelStats,
  disposeObjectTree,
  setGroupOpacity,
} from "@/lib/observatory/three-stage";

function textures() {
  return {
    surface: new THREE.Texture(),
    roughness: new THREE.Texture(),
    rings: new THREE.Texture(),
  };
}

describe("Saturn in Planetario", () => {
  it("keeps the original oblate silhouette and equatorial ring plane without moons", () => {
    const { pivot, spinTarget } = createSaturnEntry(textures(), "high", 8);
    const body = spinTarget.getObjectByName("Saturn")!;
    const rings = spinTarget.getObjectByName("Rings")!;
    expect(spinTarget.getObjectByName("Mimas")).toBeUndefined();
    expect(spinTarget.getObjectByName("Enceladus")).toBeUndefined();
    const extent = (object: THREE.Object3D) =>
      new THREE.Box3().setFromObject(object, true).getSize(new THREE.Vector3());
    const size = extent(body);
    expect(size.x / 2).toBeCloseTo(1.43058, 3);
    expect(size.y / size.x).toBeCloseTo(0.93, 3);
    expect(extent(rings).x / 2).toBeCloseTo(3.39853, 3);
    expect(extent(rings).y).toBeLessThan(0.005);
    expect(body.castShadow).toBe(true);
    expect(rings.receiveShadow).toBe(true);
    spinTarget.rotateY(1.7);
    expect(extent(rings).y).toBeLessThan(0.005);
    expect(body.getWorldPosition(new THREE.Vector3()).length()).toBeCloseTo(0);
    disposeObjectTree(pivot);
  });

  it("keeps ice in the ring bands with a smaller mobile budget and no per-rock meshes", () => {
    const desktop = createSaturnEntry(textures(), "high", 8);
    const mobile = createSaturnEntry(textures(), "mobile", 4);
    function countIce(root: THREE.Object3D) {
      const points = root.getObjectByProperty("isPoints", true) as THREE.Points;
      const position = points.geometry.getAttribute("position");
      let inner = Infinity;
      let outer = 0;
      for (let i = 0; i < position.count; i++) {
        const radius = Math.hypot(position.getX(i), position.getZ(i));
        inner = Math.min(inner, radius);
        outer = Math.max(outer, radius);
      }
      expect(inner).toBeCloseTo(1.77, 1);
      expect(outer).toBeCloseTo(3.42, 1);
      return position.count;
    }
    const high = computeModelStats(desktop.pivot);
    expect(high.instances).toBe(0);
    expect(high.triangles).toBeLessThan(45_000);
    expect(computeModelStats(mobile.pivot).triangles).toBeLessThan(high.triangles);
    expect(countIce(mobile.pivot)).toBeLessThan(countIce(desktop.pivot));
    disposeObjectTree(desktop.pivot);
    disposeObjectTree(mobile.pivot);
  });

  it("preserves atmosphere, roughness and ring opacity through fades and releases the textures", () => {
    const maps = textures();
    const released = vi.fn();
    for (const map of Object.values(maps)) map.addEventListener("dispose", released);
    const { pivot } = createSaturnEntry(maps, "high", 8);
    expect(pivot.visible).toBe(false);
    const body = pivot.getObjectByName("Saturn") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshPhysicalMaterial
    >;
    const rings = pivot.getObjectByName("Rings") as THREE.Mesh<
      THREE.BufferGeometry,
      THREE.MeshStandardMaterial
    >;
    expect(body.material.emissiveMap).toBe(maps.surface);
    expect(body.material.roughnessMap).toBe(maps.roughness);
    expect(maps.surface.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(maps.roughness.colorSpace).toBe(THREE.NoColorSpace);
    expect(maps.roughness.format).toBe(THREE.RGFormat);
    expect(maps.rings.anisotropy).toBe(8);
    expect(rings.material.premultipliedAlpha).toBe(true);
    setGroupOpacity(pivot, 0.5);
    expect(rings.material.opacity).toBeCloseTo(0.325);
    setGroupOpacity(pivot, 1);
    expect(rings.material.opacity).toBeCloseTo(0.65);
    setGroupOpacity(pivot, 0);
    expect(pivot.visible).toBe(false);
    disposeObjectTree(pivot);
    expect(released).toHaveBeenCalledTimes(3);
  });

  it("reserves the high-resolution maps for desktop", () => {
    const mobile = getSaturnTextureUrls("mobile");
    const high = getSaturnTextureUrls("high");
    expect(high.surface).not.toBe(mobile.surface);
    expect(high.roughness).not.toBe(mobile.roughness);
    expect(high.rings).toBe(mobile.rings);
    for (const quality of ["mobile", "high"] as const) {
      const urls = getSaturnTextureUrls(quality);
      expect(Object.keys(urls)).toEqual(["surface", "roughness", "rings"]);
      const bytes = Object.values(urls).reduce(
        (total, url) => total + statSync(`public${url}`).size,
        0,
      );
      expect(bytes).toBeLessThan((quality === "mobile" ? 130 : 250) * 1024);
    }
  });

  it("keeps the first frame under 60 KiB across display proportions", () => {
    for (const suffix of ["", "-wide", "-tablet", "-mobile"]) {
      expect(statSync(`public/saturn${suffix}.webp`).size).toBeLessThan(60 * 1024);
    }
  });

  it("releases the other maps if a texture fails to load", async () => {
    const released = vi.fn();
    const mock = vi
      .spyOn(THREE.TextureLoader.prototype, "loadAsync")
      .mockImplementation(async (url) => {
        if (url === getSaturnTextureUrls("high").roughness) throw new Error("Missing texture");
        const map = new THREE.Texture<HTMLImageElement>();
        map.addEventListener("dispose", released);
        return map;
      });
    try {
      await expect(loadSaturnEntry("high", 8)).rejects.toThrow("Missing texture");
      expect(released).toHaveBeenCalledTimes(2);
    } finally {
      mock.mockRestore();
    }
  });
});
