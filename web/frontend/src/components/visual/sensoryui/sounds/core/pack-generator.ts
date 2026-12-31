







import type { SoundRole } from "@/components/visual/sensoryui/config/sound-roles";
import type { SoundSynthesizer } from "@/components/visual/sensoryui/config/engine";
import type { InstrumentConfig } from "@/components/visual/sensoryui/sounds/core/instruments";
import type { BaseTune } from "@/components/visual/sensoryui/sounds/core/tunes";
import {
  INTERACTION_TUNES,
  NAVIGATION_TUNES,
  NOTIFICATION_TUNES,
  OVERLAY_TUNES,
  HERO_TUNES,
} from "@/components/visual/sensoryui/sounds/core/tunes";
import { createSoundFromTune } from "@/components/visual/sensoryui/sounds/core/factory";







export function generateSoundPack(
  instrument: InstrumentConfig
): Record<SoundRole, SoundSynthesizer> {
  return {
     
    "interaction.tap": createSoundFromTune(INTERACTION_TUNES.tap, instrument),
    "interaction.subtle": createSoundFromTune(INTERACTION_TUNES.subtle, instrument),
    "interaction.toggle": createSoundFromTune(INTERACTION_TUNES.toggle, instrument),
    "interaction.confirm": createSoundFromTune(INTERACTION_TUNES.confirm, instrument),

     
    "navigation.forward": createSoundFromTune(NAVIGATION_TUNES.forward, instrument),
    "navigation.backward": createSoundFromTune(NAVIGATION_TUNES.backward, instrument),
    "navigation.tab": createSoundFromTune(NAVIGATION_TUNES.tab, instrument),

     
    "notification.info": createSoundFromTune(NOTIFICATION_TUNES.info, instrument),
    "notification.success": createSoundFromTune(NOTIFICATION_TUNES.success, instrument),
    "notification.warning": createSoundFromTune(NOTIFICATION_TUNES.warning, instrument),
    "notification.error": createSoundFromTune(NOTIFICATION_TUNES.error, instrument),

     
    "overlay.open": createSoundFromTune(OVERLAY_TUNES.open, instrument),
    "overlay.close": createSoundFromTune(OVERLAY_TUNES.close, instrument),
    "overlay.expand": createSoundFromTune(OVERLAY_TUNES.expand, instrument),
    "overlay.collapse": createSoundFromTune(OVERLAY_TUNES.collapse, instrument),

     
    "hero.complete": createSoundFromTune(HERO_TUNES.complete, instrument),
    "hero.milestone": createSoundFromTune(HERO_TUNES.milestone, instrument),
  };
}











export function generateCustomSoundPack(
  baseInstrument: InstrumentConfig,
  instrumentOverrides?: Partial<Record<SoundRole, Partial<InstrumentConfig>>>,
  tuneOverrides?: Partial<Record<SoundRole, Partial<BaseTune>>>
): Record<SoundRole, SoundSynthesizer> {
  const basePack = generateSoundPack(baseInstrument);

   
  const rolesToRegenerate = new Set<string>();
  if (instrumentOverrides) {
    for (const role of Object.keys(instrumentOverrides)) rolesToRegenerate.add(role);
  }
  if (tuneOverrides) {
    for (const role of Object.keys(tuneOverrides)) rolesToRegenerate.add(role);
  }

  if (rolesToRegenerate.size === 0) return basePack;

   
  for (const role of rolesToRegenerate) {
    const soundRole = role as SoundRole;
    const instrumentOverride = instrumentOverrides?.[soundRole] ?? {};
    const mergedInstrument = { ...baseInstrument, ...instrumentOverride };

     
    const [category, name] = soundRole.split(".") as [string, string];

    let tune;
    switch (category) {
      case "interaction":
        tune = INTERACTION_TUNES[name as keyof typeof INTERACTION_TUNES];
        break;
      case "navigation":
        tune = NAVIGATION_TUNES[name as keyof typeof NAVIGATION_TUNES];
        break;
      case "notification":
        tune = NOTIFICATION_TUNES[name as keyof typeof NOTIFICATION_TUNES];
        break;
      case "overlay":
        tune = OVERLAY_TUNES[name as keyof typeof OVERLAY_TUNES];
        break;
      case "hero":
        tune = HERO_TUNES[name as keyof typeof HERO_TUNES];
        break;
      default:
        continue;
    }

    if (tune) {
       
      const mergedTune = tuneOverrides?.[soundRole]
        ? { ...tune, ...tuneOverrides[soundRole] }
        : tune;
      basePack[soundRole] = createSoundFromTune(mergedTune, mergedInstrument);
    }
  }

  return basePack;
}
