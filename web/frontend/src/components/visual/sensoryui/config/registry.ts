import type { SoundRole } from "./sound-roles";
import type { SoundSource } from "./engine";
import {
  softPack,
  aeroPack,
  arcadePack,
  organicPack,
  glassPack,
  industrialPack,
  minimalPack,
  retroPack,
  crispPack,
  type SoundPackName,
} from "../sounds/packs";

 
export type { SoundPackName };






export type SoundPack = Record<SoundRole, SoundSource>;

 
 
 







export const packRegistry: Record<SoundPackName, SoundPack> = {
  soft: softPack,
  aero: aeroPack,
  arcade: arcadePack,
  organic: organicPack,
  glass: glassPack,
  industrial: industrialPack,
  minimal: minimalPack,
  retro: retroPack,
  crisp: crispPack,
};





export const DEFAULT_PACK: SoundPackName = "aero";




export const roleRegistry: SoundPack = aeroPack;

