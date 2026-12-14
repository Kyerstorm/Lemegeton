"use client";

import * as React from "react";
import {
  closeAudioContext,
  playSound as enginePlaySound,
  type PlaySoundOptions,
  type SoundPlayback,
} from "./engine";
import {
  mergeConfig,
  resolveRole,
  type SensoryUIConfig,
} from "./config";
import type { SoundRole } from "./sound-roles";

 
 
 

export interface SensoryUIContextValue {
  



  playSound: (
    role: SoundRole,
    options?: PlaySoundOptions
  ) => Promise<SoundPlayback | null>;
   
  enabled: boolean;
   
  volume: number;
   
  muted: boolean;
   
  setMuted: (muted: boolean) => void;
  














  reducedMotion: boolean;
}

const SensoryUIContext = React.createContext<SensoryUIContextValue | null>(
  null
);

 
 
 

export function useSensoryUI(): SensoryUIContextValue {
  const ctx = React.useContext(SensoryUIContext);
  if (!ctx) {
    throw new Error(
      "[sensory-ui] useSensoryUI must be called inside <SensoryUIProvider>"
    );
  }
  return ctx;
}

 
 
 

function useReducedMotion(
  pref: SensoryUIConfig["reducedMotion"]
): boolean {
  const [matches, setMatches] = React.useState(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  });

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handler = (e: MediaQueryListEvent) => setMatches(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  if (pref === "force-off") return true;
  if (pref === "force-on") return false;
  return matches;
}

 
 
 

interface SensoryUIProviderProps {
  children: React.ReactNode;
  







  config?: Partial<SensoryUIConfig>;
}

export function SensoryUIProvider({
  children,
  config: configOverride,
}: SensoryUIProviderProps) {
  const config = React.useMemo(
    () => mergeConfig(configOverride ?? {}),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(configOverride)]
  );

  const [muted, setMuted] = React.useState(false);
  const reducedMotion = useReducedMotion(config.reducedMotion);
  const shouldPlay = config.enabled && !muted && !reducedMotion;

  const playSound = React.useCallback(
    async (
      role: SoundRole,
      options: PlaySoundOptions = {}
    ): Promise<SoundPlayback | null> => {
      if (typeof window === "undefined") return null;
      if (!shouldPlay) return null;

      const finalVolume = (options.volume ?? 1) * config.volume;

       
       
      const isRawSource =
        typeof role === "string" &&
        (role.startsWith("/") ||
          role.startsWith("http://") ||
          role.startsWith("https://") ||
          role.startsWith("data:"));

      const source = isRawSource ? role : resolveRole(role, config);
      if (!source) return null;

      try {
        return await enginePlaySound(source, { ...options, volume: finalVolume });
      } catch (err) {
        if (process.env.NODE_ENV === "development") {
          console.warn("[sensory-ui] Failed to play sound:", role, err);
        }
        return null;
      }
    },
    [shouldPlay, config]
  );

   
   
  React.useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    return () => {
      void closeAudioContext();
    };
  }, []);

  const value = React.useMemo(
    () => ({
      playSound,
      enabled: shouldPlay,
      volume: config.volume,
      muted,
      setMuted,
      reducedMotion,
    }),
    [playSound, shouldPlay, config.volume, muted, reducedMotion]
  );

  return (
    <SensoryUIContext.Provider value={value}>
      {children}
    </SensoryUIContext.Provider>
  );
}
