import { cleanText, requireCleanText } from "../security/security.js";

export interface ExpeditionStageOptionInput {
  key: string;
  label: string;
  targetStageId?: string | null;
  finish?: boolean;
}

export function parseTeamNames(values: readonly string[] | undefined): string[] {
  const names = (values ?? []).map(value => cleanText(value, 40)).filter(Boolean);
  if (new Set(names.map(name => name.toLocaleLowerCase("en-US"))).size !== names.length) {
    throw new Error("Team names must be distinct.");
  }
  if (names.length > 8) throw new Error("An expedition can have at most eight teams.");
  return names;
}

export function normalizeStageOptions(options: readonly ExpeditionStageOptionInput[] | undefined): ExpeditionStageOptionInput[] {
  const normalized = (options ?? []).map(option => ({
    key: requireCleanText(option.key, 24, "Option key").toLocaleLowerCase("en-US"),
    label: requireCleanText(option.label, 80, "Option label"),
    targetStageId: option.targetStageId?.trim() || null,
    finish: option.finish === true,
  }));
  if (normalized.length < 2 || normalized.length > 10) throw new Error("Choice stages need between two and ten options.");
  if (normalized.some(option => !/^[a-z0-9_-]{1,24}$/.test(option.key))) {
    throw new Error("Option keys may contain lowercase letters, numbers, underscores and hyphens.");
  }
  if (new Set(normalized.map(option => option.key)).size !== normalized.length) {
    throw new Error("Choice option keys must be distinct.");
  }
  if (normalized.some(option => option.finish && option.targetStageId)) {
    throw new Error("A finish option cannot also target another stage.");
  }
  if (normalized.some(option => option.targetStageId && !/^\d{1,20}$/.test(option.targetStageId))) {
    throw new Error("A branch target must be a stage ID from this expedition.");
  }
  return normalized;
}

export function normalizeOpensAt(value: string | undefined): string | null {
  const input = value?.trim();
  if (!input) return null;
  const time = Date.parse(input);
  if (!Number.isFinite(time)) throw new Error("Stage opening time must be a valid ISO date or timestamp.");
  return new Date(time).toISOString();
}
