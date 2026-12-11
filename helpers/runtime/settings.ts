import { query } from "../../src/utility/database/libsql/database.js";

export const FEATURE_NAMES = ["discover","archive","community","play","profile","custom-role","music","timeline","industry","identify","exchange","relay","workshop","capsule","council","expedition","casebook"] as const;
export type FeatureName = typeof FEATURE_NAMES[number];
export type FeatureSettings = Record<FeatureName, boolean>;

export function isFeatureName(value: string): value is FeatureName {
  return (FEATURE_NAMES as readonly string[]).includes(value);
}

export async function getFeatureSettings(guildId: string): Promise<FeatureSettings> {
  const states: FeatureSettings = {discover:true,archive:true,community:true,play:true,profile:true,"custom-role":true,music:true,timeline:true,industry:true,identify:true,exchange:true,relay:true,workshop:true,capsule:true,council:true,expedition:true,casebook:true};
  const rows = await query<{feature_name:string;enabled:boolean}>(
    "SELECT feature_name,enabled FROM guild_feature_settings WHERE guild_id = $1", [guildId],
  );
  for (const row of rows) if (isFeatureName(row.feature_name)) states[row.feature_name] = row.enabled;
  return states;
}

export async function isFeatureEnabled(guildId: string, feature: string): Promise<boolean> {
  if (!isFeatureName(feature)) return true;
  const rows = await query<{enabled:boolean}>(
    "SELECT enabled FROM guild_feature_settings WHERE guild_id = $1 AND feature_name = $2",
    [guildId,feature],
  );
  return rows[0]?.enabled ?? true;
}

export async function setFeatureEnabled(guildId: string, feature: FeatureName, enabled: boolean, actorId: string): Promise<void> {
  await query(
    `INSERT INTO guild_feature_settings (guild_id,feature_name,enabled,updated_by)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (guild_id,feature_name)
     DO UPDATE SET enabled=EXCLUDED.enabled,updated_by=EXCLUDED.updated_by,updated_at=NOW()`,
    [guildId,feature,enabled,actorId],
  );
}
