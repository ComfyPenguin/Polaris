import * as THREE from "three";
import { type LoadedSceneEntry, SUN_DIRECTION, polishLoadedModel } from "./three-stage";
import { type SceneQuality } from "./webgl-scenes";

// Equirectangular maps adapted from ADITYA 3D (CC BY 4.0) and NASA Black Marble 2016.
export function getEarthTextureUrls(quality: SceneQuality) {
  const suffix = quality === "mobile" ? "-mobile" : "";
  return {
    surface: `/models/earth/surface${suffix}.webp`,
    roughness: `/models/earth/roughness${suffix}.webp`,
    night: `/models/earth/night${suffix}.webp`,
    clouds: `/models/earth/clouds${suffix}.webp`,
    moon: `/models/earth/moon${suffix}.webp`,
  };
}

type EarthMaps = Record<keyof ReturnType<typeof getEarthTextureUrls>, THREE.Texture>;

// Normalized observatory units matching the original Earth & Moon stage geometry.
const EARTH_RADIUS = 3.0774;
const CLOUDS_RADIUS = 3.118;
const ATMOS_OUTER_RADIUS = 3.415;
const MOON_RADIUS = 0.8386;
const MOON_DISTANCE = -15.3871;

// Preserve exact Iberian/Mediterranean framing and Moon phase from the source hierarchy.
const EARTH_Y_ROTATION = Math.PI + 2 * Math.asin(0.020334109663963318);
const CLOUDS_Y_ROTATION = Math.PI + 2 * Math.asin(0.023478098213672638);
const MOON_Y_ROTATION = -Math.PI / 2 + 2 * (Math.asin(0.7093247567186313) - Math.PI / 4);

function createSinglePassAtmosphere(): THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial> {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uSunDir: { value: SUN_DIRECTION.clone() },
      uOpacity: { value: 1 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      varying vec3 vCenter;
      varying float vScale;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vCenter = vec3(modelMatrix[3].xyz);
        vScale = length(modelMatrix[0].xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uSunDir;
      uniform float uOpacity;
      varying vec3 vWorldPos;
      varying vec3 vCenter;
      varying float vScale;

      const float PI = 3.14159265359;
      const vec3 OUTER_COLOR = vec3(0.059081, 0.153890, 0.225192);
      const vec3 INNER_COLOR = vec3(0.001668, 0.054370, 0.216353);
      const vec3 SUN_IRRADIANCE = vec3(1.0, 0.913099, 0.806952) * 2.85;
      const vec3 RIM_IRRADIANCE = vec3(0.223228, 0.520996, 1.0) * 0.14;
      const vec3 HEMI_SKY = vec3(0.104616, 0.262251, 0.791298);
      const vec3 HEMI_GROUND = vec3(0.001821, 0.002732, 0.006049);

      float outerAlphaProfile(float v) {
        float clamped = clamp(v, 0.0, 1.0);
        float rise = 0.008 + 0.268 * pow(clamped, 2.22);
        float drop = 1.0 - smoothstep(0.89, 1.0, clamped) * 0.56;
        return rise * drop;
      }

      float innerAlphaProfile(float v) {
        // Linear ramp matching the 4-row radial profile of Atmosphere_Inner_Glow.007.
        return mix(0.086, 0.302, clamp(v, 0.0, 1.0));
      }

      vec3 evalPhysicalLight(vec3 albedo, vec3 n, vec3 v, vec3 l, vec3 lightColor) {
        float dotNL = max(dot(n, l), 0.0);
        if (dotNL <= 0.0) return vec3(0.0);
        float dotNV = max(dot(n, v), 0.0);
        vec3 h = normalize(l + v);
        float dotVH = max(dot(v, h), 0.0);
        float f = 0.04 + 0.96 * pow(1.0 - dotVH, 5.0);
        float vis = 0.5 / max(dotNL + dotNV, 1e-4);
        // Smooth the grazing terminator when dotNV == 0 on inward-wound outer shells.
        float specMask = dotNV > 0.01 ? 1.0 : smoothstep(0.0, 0.05, dotNL);
        vec3 brdf = (albedo + vec3(f * vis * specMask)) / PI;
        return brdf * lightColor * dotNL;
      }

      vec3 shellRadiance(vec3 albedo, vec3 n, vec3 v, vec3 sunDir) {
        vec3 direct = evalPhysicalLight(albedo, n, v, sunDir, SUN_IRRADIANCE)
                    + evalPhysicalLight(albedo, n, v, -sunDir, RIM_IRRADIANCE);
        vec3 hemi = (albedo / PI) * mix(HEMI_GROUND, HEMI_SKY, 0.5 * n.y + 0.5) * 0.06;
        vec3 env = (albedo + vec3(0.04)) * vec3(0.004, 0.005, 0.007);
        return direct + hemi + env;
      }

      void main() {
        vec3 ro = (cameraPosition - vCenter) / max(vScale, 0.0001);
        vec3 rd = normalize(vWorldPos - cameraPosition);
        float tClosest = -dot(ro, rd);
        float b2 = max(0.0, dot(ro, ro) - tClosest * tClosest);
        float b = sqrt(b2);
        if (b >= ${ATMOS_OUTER_RADIUS.toFixed(4)}) discard;

        vec3 vDir = -rd;
        vec3 sunDir = normalize(uSunDir);
        vec3 radiance = vec3(0.0);

        // Outer halo (20 shells across r in [3.1043, 3.4114], inward winding -> back hemisphere outside globe).
        float beyondHorizon = smoothstep(3.074, 3.081, b);
        if (beyondHorizon > 0.001 && b < 3.4114) {
          float sStart = sqrt(clamp((b - 3.1043) / 0.3071, 0.0, 1.0));
          float ds = 1.0 - sStart;
          if (ds > 0.0001) {
            const int OUTER_STEPS = 10;
            vec3 outerSum = vec3(0.0);
            for (int i = 0; i < OUTER_STEPS; i++) {
              float s = sStart + ((float(i) + 0.5) / float(OUTER_STEPS)) * ds;
              float r = 3.1043 + 0.3071 * s * s;
              float cosTheta = sqrt(max(0.0, 1.0 - b2 / (r * r)));
              float viewFade = smoothstep(0.0, 0.28, cosTheta);
              vec3 n = normalize(ro + rd * (tClosest + r * cosTheta));
              float w = (20.0 * ds / float(OUTER_STEPS)) * 0.715 * outerAlphaProfile(1.0 - s) * viewFade;
              outerSum += shellRadiance(OUTER_COLOR, n, vDir, sunDir) * w;
            }
            radiance += outerSum * beyondHorizon;
          }
        }

        // Inner sapphire glow (5 shells across r in [3.140, 3.238], outward winding -> front hemisphere).
        if (b < 3.238) {
          float sStart = clamp((-0.068 + sqrt(0.068 * 0.068 + 0.120 * max(0.0, b - 3.140))) / 0.060, 0.0, 1.0);
          float ds = 1.0 - sStart;
          if (ds > 0.0001) {
            const int INNER_STEPS = 6;
            for (int i = 0; i < INNER_STEPS; i++) {
              float s = sStart + ((float(i) + 0.5) / float(INNER_STEPS)) * ds;
              float r = 3.140 + 0.068 * s + 0.030 * s * s;
              float cosTheta = sqrt(max(0.0, 1.0 - b2 / (r * r)));
              vec3 n = normalize(ro + rd * (tClosest - r * cosTheta));
              float w = (5.0 * ds / float(INNER_STEPS)) * innerAlphaProfile(1.0 - s);
              radiance += shellRadiance(INNER_COLOR, n, vDir, sunDir) * w;
            }
          }
        }

        gl_FragColor = vec4(radiance, uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.FrontSide,
    blending: THREE.AdditiveBlending,
  });
  material.userData.baseOpacity = 1;
  material.userData.baseTransparent = true;

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(ATMOS_OUTER_RADIUS, 64, 40), material);
  mesh.name = "Atmosphere";
  mesh.renderOrder = 3;
  return mesh;
}

export function createEarthEntry(maps: EarthMaps, quality: SceneQuality, anisotropy: number) {
  const mobile = quality === "mobile";
  for (const map of Object.values(maps)) {
    map.colorSpace = map === maps.roughness ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
  }
  maps.roughness.format = THREE.RGFormat;
  maps.clouds.offset.set(-0.28, 0);

  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS, mobile ? 80 : 128, mobile ? 48 : 64),
    new THREE.MeshPhysicalMaterial({
      name: "Planet",
      map: maps.surface,
      roughnessMap: maps.roughness,
      roughness: 1,
      metalness: 0,
      specularIntensity: 0.781745167168436,
      emissive: new THREE.Color(0.48, 0.34, 0.21),
      emissiveMap: maps.night,
    }),
  );
  globe.name = "EarthSurface";
  globe.rotation.y = EARTH_Y_ROTATION;
  globe.renderOrder = 1;

  const clouds = new THREE.Mesh(
    new THREE.SphereGeometry(CLOUDS_RADIUS, mobile ? 64 : 96, mobile ? 40 : 56),
    new THREE.MeshPhysicalMaterial({
      name: "Planet.001",
      map: maps.clouds,
      color: new THREE.Color(0.361400573319718, 0.361400573319718, 0.361400573319718),
      roughness: 1,
      metalness: 0,
      specularIntensity: 0,
    }),
  );
  clouds.name = "cloud_7";
  clouds.rotation.y = CLOUDS_Y_ROTATION;

  const moon = new THREE.Mesh(
    new THREE.SphereGeometry(MOON_RADIUS, mobile ? 24 : 36, mobile ? 16 : 24),
    new THREE.MeshPhysicalMaterial({
      name: "moon_1",
      map: maps.moon,
      roughness: 1,
      metalness: 0,
      specularIntensity: 0,
    }),
  );
  moon.name = "Moon";
  moon.position.set(0, 0, MOON_DISTANCE);
  moon.rotation.y = MOON_Y_ROTATION;

  const atmosphere = mobile
    ? (() => {
        const outer = createSinglePassAtmosphere();
        outer.geometry.dispose();
        outer.geometry = new THREE.SphereGeometry(ATMOS_OUTER_RADIUS, 48, 32);
        return outer;
      })()
    : createSinglePassAtmosphere();

  const spinTarget = new THREE.Group();
  spinTarget.add(globe, clouds, atmosphere, moon);
  polishLoadedModel(spinTarget, "earth", anisotropy);

  const pivot = new THREE.Group();
  pivot.add(spinTarget);
  pivot.visible = false;

  return {
    pivot,
    spinTarget,
    // The cloud layer inherits Earth's spin and drifts slowly eastward.
    advanceCloudRotation: (elapsedSeconds: number) => {
      clouds.rotateY(0.03 * elapsedSeconds);
    },
  } satisfies LoadedSceneEntry;
}

export async function loadEarthEntry(quality: SceneQuality, anisotropy: number) {
  const loader = new THREE.TextureLoader();
  const urls = getEarthTextureUrls(quality);
  const keys = Object.keys(urls) as (keyof EarthMaps)[];
  const results = await Promise.allSettled(keys.map((key) => loader.loadAsync(urls[key])));
  const maps = {} as EarthMaps;
  const failed = results.find((result) => result.status === "rejected");
  for (const [i, result] of results.entries()) {
    if (result.status === "fulfilled") {
      if (failed) result.value.dispose();
      else maps[keys[i]!] = result.value;
    }
  }
  if (failed) throw failed.reason;
  return createEarthEntry(maps, quality, anisotropy);
}
