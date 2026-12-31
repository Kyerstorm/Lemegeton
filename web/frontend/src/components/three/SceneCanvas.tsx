"use client";

import { useEffect, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { WebGPURenderer } from "three/webgpu";
import type { Group } from "three";
import { MonochromeScene } from "@/components/three/MonochromeScene";
import { disposeScene } from "@/components/three/DisposeScene";
import { SCENE_CONFIG, type SceneRenderer } from "@/components/three/SceneConfig";
import { WebGLFallback } from "@/components/three/WebGLFallback";

const createWebGPURenderer = async (props: unknown) => {
  const renderer = new WebGPURenderer({
    ...(props as ConstructorParameters<typeof WebGPURenderer>[0]),
    alpha: true,
    antialias: true,
    powerPreference: "low-power",
  });
  await renderer.init();
  return renderer;
};

export function SceneCanvas({ renderer }: { renderer: SceneRenderer }) {
  const scene = useRef<Group>(null);
  const [pageVisible, setPageVisible] = useState(true);

  useEffect(() => {
    const updateVisibility = () => setPageVisible(!document.hidden);
    updateVisibility();
    document.addEventListener("visibilitychange", updateVisibility);
    return () => document.removeEventListener("visibilitychange", updateVisibility);
  }, []);

  useEffect(() => {
    const mountedScene = scene.current;
    return () => disposeScene(mountedScene);
  }, []);

  return (
    <Canvas
      frameloop={pageVisible ? "always" : "never"}
      dpr={[SCENE_CONFIG.dpr[0], SCENE_CONFIG.dpr[1]]}
      camera={{ position: [...SCENE_CONFIG.camera.position], fov: SCENE_CONFIG.camera.fov }}
      gl={renderer === "webgpu"
        ? createWebGPURenderer
        : { alpha: true, antialias: true, powerPreference: "low-power" }}
      fallback={<WebGLFallback />}
    >
      <ambientLight intensity={0.55} />
      <pointLight position={[3, 3, 4]} intensity={3} color="#ffffff" />
      <group ref={scene} dispose={null}>
        <MonochromeScene renderer={renderer} />
      </group>
    </Canvas>
  );
}
