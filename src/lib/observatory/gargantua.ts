import * as THREE from "three";
import { createFlowField, fragment } from "./gargantua-shader";
import type { LoadedSceneEntry } from "./three-stage";

const roll = -THREE.MathUtils.degToRad(13);

// The disk is shaded in screen space, anchored at the projected world-space pivot.
// The transparent regions reveal the same Galaxy backdrop as Earth and Saturn.
export function createGargantuaBlackHoleEntry() {
  const field = new THREE.DataTexture(createFlowField(), 256, 256, THREE.RGFormat);
  field.minFilter = field.magFilter = THREE.LinearFilter;
  field.wrapS = field.wrapT = THREE.RepeatWrapping;
  field.needsUpdate = true;

  const center = new THREE.Vector2();
  const params = new THREE.Vector3();
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexShader: `void main() { gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: fragment,
    uniforms: {
      field: { value: field },
      center: { value: center },
      params: { value: params },
      uOpacity: { value: 1 },
    },
    transparent: true,
    premultipliedAlpha: true,
    toneMapped: false,
    depthTest: false,
    depthWrite: false,
  });
  material.addEventListener("dispose", () => field.dispose());

  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  quad.renderOrder = 5;
  const spinTarget = new THREE.Group();
  spinTarget.add(quad);
  const pivot = new THREE.Group();
  pivot.add(spinTarget);
  pivot.visible = false;

  const projected = new THREE.Vector3();
  return {
    pivot,
    spinTarget,
    updateShaderUniforms(camera, elapsedSeconds, width, height) {
      projected.copy(pivot.position).project(camera);
      center.set((projected.x + 1) * width * 0.5, (projected.y + 1) * height * 0.5);
      const depth = camera.position.z - pivot.position.z;
      const pixelsPerUnit = (height * camera.projectionMatrix.elements[5]) / (2 * depth);
      params.set(elapsedSeconds, roll, pivot.scale.x * pixelsPerUnit);
    },
  } satisfies LoadedSceneEntry;
}
