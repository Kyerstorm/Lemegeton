import { fromZodError } from "zod-validation-error";
import { z, type ZodError } from "zod";

const discordSnowflake = z.string().regex(/^\d{17,20}$/);

export function formatDashboardValidationError(error: ZodError): string {
  return fromZodError(error).toString();
}

export const setCommandRequestSchema = z.object({
  enabled: z.boolean(),
  actor_id: discordSnowflake,
});

export function createSaveCommandSettingsRequestSchema(maxUpdates: number) {
  return z.object({
    actor_id: discordSnowflake,
    expected_revision: z.string().regex(/^[a-f0-9]{64}$/),
    updates: z.array(z.object({
      fullname: z.string().min(1),
      enabled: z.boolean(),
    })).max(maxUpdates),
  });
}

export const actorRequestSchema = z.object({
  actor_id: discordSnowflake,
});

export const saveCommandAccessRequestSchema = z.object({
  actor_id: discordSnowflake,
  expected_revision: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  role_mode: z.enum(["everyone", "include", "exclude"]),
  channel_mode: z.enum(["all", "include", "exclude"]),
  role_ids: z.array(discordSnowflake).max(100),
  channel_ids: z.array(discordSnowflake).max(100),
});

export const dashboardIssueRequestSchema = z.object({
  guild_id: discordSnowflake,
  user_id: discordSnowflake,
  username: z.unknown().transform(value =>
    typeof value === "string" ? value.slice(0, 120) : "Dashboard user",
  ),
  component: z.string().regex(/^[a-z0-9._-]{1,80}$/i),
  path: z.string().max(512).refine(value =>
    value.startsWith("/") && !/[?#]/.test(value),
  ),
  message: z.string().min(1).max(2_000).refine(value => value.trim().length > 0),
  stack: z.unknown().transform(value =>
    typeof value === "string" ? value : "",
  ).pipe(z.string().max(12_000)),
});

export const consentRequestSchema = z.object({
  accepted: z.literal(true),
});

export const adminPrincipalRequestSchema = z.object({
  actor_id: discordSnowflake,
  user_id: discordSnowflake,
  role: z.enum(["developer", "administrator"]),
});
