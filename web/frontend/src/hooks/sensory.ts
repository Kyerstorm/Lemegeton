"use client";

import { createContext, useCallback, useContext } from "react";
import type { PlaySoundOptions, SoundPlayback } from "../components/designsystem/sensoryui/config/engine";
import type { SoundRole } from "../components/designsystem/sensoryui/config/sound-roles";

export interface SensoryUIContextValue {
  playSound: (role: SoundRole, options?: PlaySoundOptions) => Promise<SoundPlayback | null>;
  enabled: boolean;
  volume: number;
  muted: boolean;
  setMuted: (muted: boolean) => void;
  reducedMotion: boolean;
}

export const SensoryUIContext = createContext<SensoryUIContextValue | null>(null);

function useSensoryUI(): SensoryUIContextValue {
  const value = useContext(SensoryUIContext);
  if (!value) {
    throw new Error("[sensory-ui] useSensoryUI must be called inside <SensoryUIProvider>");
  }
  return value;
}

export interface UsePlaySoundOptions {
  sound: SoundRole | (string & {});
  volume?: number;
}

export interface UsePlaySoundReturn {
  play: () => void;
  enabled: boolean;
}

function usePlaySound({ sound, volume }: UsePlaySoundOptions): UsePlaySoundReturn {
  const { playSound, enabled } = useSensoryUI();
  const play = useCallback(() => {
    void playSound(sound as SoundRole, { volume });
  }, [playSound, sound, volume]);
  return { play, enabled };
}

export { useSensoryUI, usePlaySound };
