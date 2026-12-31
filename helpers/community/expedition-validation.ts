import { cleanText } from "@/helpers/security/security.js";
import { z } from "zod";

export interface ExpeditionStageOptionInput {
  key: string;
  label: string;
  targetStageId?: string | null;
  finish?: boolean;
}

const teamNamesSchema = z.array(z.string())
  .transform(values => values.map(value => cleanText(value, 40)).filter(Boolean))
  .superRefine((names, context) => {
    if (new Set(names.map(name => name.toLocaleLowerCase("en-US"))).size !== names.length) {
      context.addIssue({ code: "custom", message: "Team names must be distinct." });
    }
    if (names.length > 8) {
      context.addIssue({ code: "custom", message: "An expedition can have at most eight teams." });
    }
  });

const stageOptionSchema = z.object({
  key: z.string()
    .transform(value => cleanText(value, 24).toLocaleLowerCase("en-US"))
    .pipe(z.string().min(1, "Option key is required.")
      .refine(value => /^[a-z0-9_-]{1,24}$/.test(value),
        "Option keys may contain lowercase letters, numbers, underscores and hyphens.")),
  label: z.string()
    .transform(value => cleanText(value, 80))
    .pipe(z.string().min(1, "Option label is required.")),
  targetStageId: z.string().nullable().optional()
    .transform(value => value?.trim() || null)
    .refine(value => value === null || /^\d{1,20}$/.test(value),
      "A branch target must be a stage ID from this expedition."),
  finish: z.unknown().transform(value => value === true),
});

const stageOptionsSchema = z.array(stageOptionSchema)
  .min(2, "Choice stages need between two and ten options.")
  .max(10, "Choice stages need between two and ten options.")
  .superRefine((options, context) => {
    if (new Set(options.map(option => option.key)).size !== options.length) {
      context.addIssue({ code: "custom", message: "Choice option keys must be distinct." });
    }
    if (options.some(option => option.finish && option.targetStageId)) {
      context.addIssue({ code: "custom", message: "A finish option cannot also target another stage." });
    }
  });

export function parseTeamNames(values: readonly string[] | undefined): string[] {
  const parsed = teamNamesSchema.safeParse([...(values ?? [])]);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Team names are invalid.");
  return parsed.data;
}

export function normalizeStageOptions(options: readonly ExpeditionStageOptionInput[] | undefined): ExpeditionStageOptionInput[] {
  const parsed = stageOptionsSchema.safeParse([...(options ?? [])]);
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Expedition choice options are invalid.");
  return parsed.data;
}

const opensAtSchema = z.string().optional()
  .transform(value => value?.trim() ?? "")
  .refine(value => !value || Number.isFinite(Date.parse(value)),
    "Stage opening time must be a valid ISO date or timestamp.")
  .transform(value => value ? new Date(value).toISOString() : null);

export function normalizeOpensAt(value: string | undefined): string | null {
  const parsed = opensAtSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? "Stage opening time must be a valid ISO date or timestamp.");
  }
  return parsed.data;
}
