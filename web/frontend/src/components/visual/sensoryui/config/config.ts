






import type { SoundCategory, SoundRole } from "@/components/visual/sensoryui/config/sound-roles";
import type { SoundSource } from "@/components/visual/sensoryui/config/engine";
import { packRegistry, type SoundPackName } from "@/components/visual/sensoryui/config/registry";

export interface SensoryUIConfig {
   
  enabled: boolean;
   
  volume: number;
  








  theme: SoundPackName | (string & {});
   
  categories: Record<SoundCategory, boolean>;
  






  overrides: Partial<Record<SoundRole, string>>;
  





  reducedMotion: "inherit" | "force-off" | "force-on";
}






export const defaultConfig: SensoryUIConfig = {
  enabled: true,
  volume: 0.35,
  theme: "aero",
  categories: {
    interaction: true,
    overlay: true,
    navigation: true,
    notification: true,
    hero: false,  
  },
  overrides: {},
  reducedMotion: "inherit",
};

export function mergeConfig(
  user: Partial<SensoryUIConfig>
): SensoryUIConfig {
  return {
    ...defaultConfig,
    ...user,
    categories: {
      ...defaultConfig.categories,
      ...(user.categories ?? {}),
    },
    overrides: {
      ...defaultConfig.overrides,
      ...(user.overrides ?? {}),
    },
  };
}










export function resolveRole(
  role: SoundRole,
  config: SensoryUIConfig
): SoundSource | null {
  const category = role.split(".")[0] as SoundCategory;

  if (config.categories[category] === false) return null;

   
  const override = config.overrides[role];
  if (override) return override;

   
  const packName = config.theme as SoundPackName;
  const pack = packRegistry[packName] ?? packRegistry.aero;
  const source = pack[role];

  return source ?? null;
}
