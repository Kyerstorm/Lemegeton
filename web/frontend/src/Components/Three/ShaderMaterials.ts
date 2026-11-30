import { MeshPhysicalMaterial } from "three";
import { MeshPhysicalNodeMaterial } from "three/webgpu";
import { normalLocal, time, wgslFn } from "three/tsl";
import monochromeShader from "./monochrome.wgsl";

const monochromeColor = wgslFn(monochromeShader);

export function createWebGPUMonochromeMaterial(): MeshPhysicalNodeMaterial {
  const material = new MeshPhysicalNodeMaterial();
  // wgslFn currently erases the WGSL return-vector type from its TypeScript declaration.
  material.colorNode = monochromeColor({
    normal: normalLocal,
    timeSeconds: time,
  }) as unknown as NonNullable<MeshPhysicalNodeMaterial["colorNode"]>;
  material.roughness = 0.38;
  material.metalness = 0.2;
  material.clearcoat = 0.45;
  return material;
}

export function createWebGLMonochromeMaterial(): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({
    color: "#777777",
    roughness: 0.38,
    metalness: 0.2,
    clearcoat: 0.45,
  });
}
