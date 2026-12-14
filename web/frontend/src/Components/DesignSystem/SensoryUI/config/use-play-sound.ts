"use client";

import * as React from "react";

import { useSensoryUI } from "./provider";
import type { SoundRole } from "./sound-roles";

export interface UsePlaySoundOptions {
  



  sound: SoundRole | (string & {});
  



  volume?: number;
}

export interface UsePlaySoundReturn {
  

  play: () => void;
  

  enabled: boolean;
}














export function usePlaySound({
  sound,
  volume,
}: UsePlaySoundOptions): UsePlaySoundReturn {
  const { playSound, enabled } = useSensoryUI();

  const play = React.useCallback(() => {
    void playSound(sound as SoundRole, { volume });
  }, [playSound, sound, volume]);

  return { play, enabled };
}
