"use client";

import dynamic from "next/dynamic";
import { Component, useEffect, useState, type ReactNode } from "react";
import { SCENE_CONFIG, type SceneRenderer } from "./SceneConfig";
import { WebGLFallback } from "./WebGLFallback";

const SceneCanvas = dynamic(
  () => import("./SceneCanvas").then(module => module.SceneCanvas),
  { ssr: false, loading: () => <WebGLFallback /> },
);

class SceneErrorBoundary extends Component<
  { children: ReactNode; onFailure: () => void },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
    return this.state.failed ? <WebGLFallback /> : this.props.children;
  }
}

type NavigatorWithGPU = Navigator & {
  gpu?: { requestAdapter: () => Promise<unknown | null> };
};

type SceneMode = "hidden" | "checking" | "static" | SceneRenderer;

function supportsWebGL2(): boolean {
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("webgl2");
    if (!context) return false;
    context.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

async function detectRenderer(): Promise<"webgpu" | "webgl" | "static"> {
  const gpu = (navigator as NavigatorWithGPU).gpu;
  if (window.isSecureContext && gpu) {
    try {
      if (await gpu.requestAdapter()) return "webgpu";
    } catch {
      // Adapter discovery can fail even when the API is present.
    }
  }
  return supportsWebGL2() ? "webgl" : "static";
}

export function SceneLoader() {
  const [mode, setMode] = useState<SceneMode>("hidden");

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let mounted = true;
    let revision = 0;

    const update = () => {
      const currentRevision = ++revision;
      if (window.innerWidth < SCENE_CONFIG.desktopMinWidth) {
        setMode("hidden");
        return;
      }
      if (motion.matches) {
        setMode("static");
        return;
      }

      setMode("checking");
      void detectRenderer().then(renderer => {
        if (mounted && revision === currentRevision) setMode(renderer);
      });
    };

    update();
    window.addEventListener("resize", update);
    motion.addEventListener("change", update);
    return () => {
      mounted = false;
      revision += 1;
      window.removeEventListener("resize", update);
      motion.removeEventListener("change", update);
    };
  }, []);

  if (mode === "hidden") return null;
  if (mode === "checking" || mode === "static") return <WebGLFallback />;

  const recover = () => {
    setMode(current => current === "webgpu" && supportsWebGL2() ? "webgl" : "static");
  };

  return (
    <SceneErrorBoundary key={mode} onFailure={recover}>
      <SceneCanvas renderer={mode} />
    </SceneErrorBoundary>
  );
}
