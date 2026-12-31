"use client";

import * as React from "react";
import {
  closeAudioContext,
  playSound as enginePlaySound,
  type PlaySoundOptions,
} from "@/components/visual/sensoryui/config/engine";
import { SensoryUIContext } from "@/hooks/sensory";
import { useReducedMotion } from "@/hooks/ui";
import {
  mergeConfig,
  resolveRole,
  type SensoryUIConfig,
} from "@/components/visual/sensoryui/config/config";
import type { SoundRole } from "@/components/visual/sensoryui/config/sound-roles";

 
 
 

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
