import * as THREE from "three";
import { type LoadedSceneEntry, polishLoadedModel } from "./three-stage";
import { type SceneQuality, createMulberry32 } from "./webgl-scenes";

// Equirectangular maps adapted from Nestaeric's CC BY 4.0 Saturn model.
export function getSaturnTextureUrls(quality: SceneQuality) {
  const suffix = quality === "mobile" ? "-mobile" : "";
  return {
    surface: `/models/saturn/surface${suffix}.webp`,
    roughness: `/models/saturn/roughness${suffix}.webp`,
    rings: "/models/saturn/rings.webp",
  };
}

type SaturnMaps = Record<keyof ReturnType<typeof getSaturnTextureUrls>, THREE.Texture>;

// In observatory units after the original model's bounding box normalization.
const EQUATOR = 1.430575;
const POLAR_RATIO = 0.93;
const OUTER_RING = 3.39853;

function createRings(map: THREE.Texture, segments: number) {
  // Radial distances and their corresponding rows in the source opacity profile.
  const radii = [0.52399, 0.61207, 0.6571, 0.76249, 0.86747, 0.91232, 1];
  const rows = [0, 0.1875, 0.28125, 0.5, 0.71875, 0.8125, 1];
  const geometry = new THREE.RingGeometry(0.5, 1, segments, radii.length - 1);
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < position.count; i++) {
    const row = Math.floor(i / (segments + 1));
    const u = (i % (segments + 1)) / segments;
    const radius = OUTER_RING * radii[row]!;
    const angle = u * Math.PI * 2;
    position.setXYZ(i, radius * Math.cos(angle), radius * Math.sin(angle), 0);
    uv.setXY(i, u + 0.75, rows[row]!);
  }
  map.flipY = false;
  const material = new THREE.MeshStandardMaterial({
    name: "saturn2_B",
    map,
    color: new THREE.Color().setScalar(1.018),
    roughness: 0.85,
    opacity: 0.65,
    premultipliedAlpha: true,
    forceSinglePass: true,
  });
  const rings = new THREE.Mesh(geometry, material);
  rings.name = "Rings";
  rings.rotation.set(-Math.PI / 2, Math.PI / 4, 0, "YXZ");
  return rings;
}

// Equal-population radial bins from the original 283,229 shards. Preserve the
// sparse inner ring and the denser outer bands without storing instance matrices.
const ICE_RADII = [
  1.7668, 1.888, 1.9726, 2.0507, 2.1233, 2.1911, 2.2763, 2.3621, 2.4472, 2.5137, 2.5708, 2.6182,
  2.6504, 2.6801, 2.7116, 2.756, 2.7855, 2.8235, 2.8589, 2.8877, 2.917, 2.9548, 3.0121, 3.0509,
  3.0858, 3.1262, 3.1721, 3.2163, 3.2511, 3.2764, 3.3081, 3.3709, 3.4297,
];

function createRingIce(count: number) {
  const random = createMulberry32(0x5a7);
  const positions = new Float32Array(count * 3);
  const facets = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const bin = random() * (ICE_RADII.length - 1);
    const j = Math.floor(bin);
    const r = THREE.MathUtils.lerp(ICE_RADII[j]!, ICE_RADII[j + 1]!, bin - j);
    const angle = random() * Math.PI * 2;
    positions[i * 3] = r * Math.cos(angle);
    positions[i * 3 + 1] = (random() - random()) * 0.004;
    positions[i * 3 + 2] = r * Math.sin(angle);
    const azimuth = random() * Math.PI * 2;
    const y = random() * 2 - 1;
    const length = Math.sqrt(1 - y * y);
    facets[i * 3] = length * Math.cos(azimuth);
    facets[i * 3 + 1] = y;
    facets[i * 3 + 2] = length * Math.sin(azimuth);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.BufferAttribute(facets, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: new THREE.Vector3() },
      uOpacity: { value: 1 },
      uHeight: { value: 1 },
      uRadii: { value: new THREE.Vector3(EQUATOR, EQUATOR * POLAR_RATIO, EQUATOR) },
    },
    vertexShader: `
      uniform vec3 uSunDir, uRadii;
      uniform float uHeight;
      varying vec3 vRadiance;
      varying float vCoverage;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;

        // Test the ray to the Sun against the oblate globe in body space.
        vec3 p = position / uRadii;
        vec3 d = normalize((uSunDir * mat3(modelMatrix)) / uRadii);
        vec3 closest = p + d * max(0.0, -dot(p, d));
        float light = smoothstep(0.98, 1.02, dot(closest, closest));

        // Reflections move with each shard's facet, never with screen-space noise.
        vec3 sun = mat3(viewMatrix) * uSunDir;
        vec3 halfway = normalize(sun - normalize(mv.xyz));
        float alignment = abs(dot(normalize(normalMatrix * normal), halfway));
        float r = length(position.xz);
        float denseBelt = smoothstep(2.2, 2.4, r) * (1.0 - smoothstep(2.88, 2.98, r));
        // A broad sheen, smaller reflections and occasional mirror-like flashes.
        float sparkle = 0.115 * alignment + 0.12 * pow(alignment, 18.0)
                      + 2.4 * pow(alignment, 49.0);
        sparkle *= mix(smoothstep(2.2, 3.2, r) + 0.85, 0.20, denseBelt);
        vec3 tint = mix(vec3(1., .89, .74), vec3(.87, .94, 1.), normal.y * .5 + .5);
        vRadiance = light * tint * (0.027 + sparkle);
        float size = uHeight * projectionMatrix[1][1] * 0.002 / max(0.1, -mv.z);
        vCoverage = clamp(size * size, 0.15, 1.0) * mix(0.11, 1.0, smoothstep(0.0, 0.3, sparkle));
        gl_PointSize = clamp(size * 1.7, 1.4, 4.0);
      }
    `,
    fragmentShader: `
      uniform float uOpacity;
      varying vec3 vRadiance;
      varying float vCoverage;
      void main() {
        vec2 p = gl_PointCoord * 2.0 - 1.0;
        float intensity = 1.0 - smoothstep(0.0, 1.0, dot(p, p));
        gl_FragColor = vec4(vRadiance, 1.0) * (uOpacity * vCoverage * intensity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const ice = new THREE.Points(geometry, material);
  ice.renderOrder = 3;
  return ice;
}

export function createSaturnEntry(maps: SaturnMaps, quality: SceneQuality, anisotropy: number) {
  const mobile = quality === "mobile";
  for (const map of Object.values(maps)) {
    map.colorSpace = map === maps.roughness ? THREE.NoColorSpace : THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
  }
  // Standard materials read roughness from green. RG8 halves the map's GPU storage.
  maps.roughness.format = THREE.RGFormat;
  const globe = new THREE.Mesh(
    new THREE.SphereGeometry(EQUATOR, mobile ? 128 : 176, mobile ? 72 : 88),
    new THREE.MeshPhysicalMaterial({
      name: "saturn1_A",
      map: maps.surface,
      roughnessMap: maps.roughness,
      color: new THREE.Color(0.55, 0.55, 0.55),
      specularColor: new THREE.Color(0.23, 0.23, 0.23),
    }),
  );
  globe.name = "Saturn";
  globe.scale.y = POLAR_RATIO;
  globe.rotation.y = Math.PI / 4;
  const rings = createRings(maps.rings, mobile ? 192 : 256);

  const ice = createRingIce(mobile ? 56_000 : 72_000);
  const spinTarget = new THREE.Group();
  spinTarget.add(globe, rings, ice);
  polishLoadedModel(spinTarget, "planetaria", null, anisotropy);
  // Combine the original two translucent sheets in one draw. Premultiply in
  // linear space before the direct render path applies the display transform.
  const lightRings = rings.material.onBeforeCompile;
  rings.material.onBeforeCompile = (shader, renderer) => {
    lightRings.call(rings.material, shader, renderer);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <map_fragment>",
        "#include <map_fragment>\ndiffuseColor.a *= 2.0 - diffuseColor.a;",
      )
      .replace(
        "#include <opaque_fragment>",
        "outgoingLight *= diffuseColor.a;\n#include <opaque_fragment>",
      )
      .replace("#include <premultiplied_alpha_fragment>", "");
  };
  const pivot = new THREE.Group();
  pivot.add(spinTarget);
  pivot.visible = false;
  return {
    pivot,
    spinTarget,
    updateShaderUniforms(_camera, _elapsed, _width, height) {
      ice.material.uniforms.uHeight!.value = height;
    },
  } satisfies LoadedSceneEntry;
}

export async function loadSaturnEntry(quality: SceneQuality, anisotropy: number) {
  const loader = new THREE.TextureLoader();
  const urls = getSaturnTextureUrls(quality);
  const keys = Object.keys(urls) as (keyof SaturnMaps)[];
  const results = await Promise.allSettled(keys.map((key) => loader.loadAsync(urls[key])));
  const maps = {} as SaturnMaps;
  const failed = results.find((result) => result.status === "rejected");
  for (const [i, result] of results.entries()) {
    if (result.status === "fulfilled") {
      if (failed) result.value.dispose();
      else maps[keys[i]!] = result.value;
    }
  }
  if (failed) throw failed.reason;
  return createSaturnEntry(maps, quality, anisotropy);
}
