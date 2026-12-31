"use client";

import { useCallback, useEffect, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { api } from "@/lib/api";
import { dashboardRoutes } from "@/lib/routes";
import { validateArchiveSettings } from "@/lib/validation";
import { archiveSettingsSchema } from "@/lib/schemas";
import type { ArchiveSettings, ArchiveSettingsResponse } from "@/types/dashboard";
import type { Page } from "@/components/layout/navigation";
import { ConfigurationNav } from "@/components/features/commands/ConfigurationNav";
import { FormField } from "@/components/forms/FormField";
import { FormSection } from "@/components/forms/FormSection";
import { SaveChangesBar } from "@/components/forms/SaveChangesBar";
import { SectionError } from "@/components/feedback/SectionError";
import { Card, SectionHeading, Skeleton } from "@/components/ui";
import { useSaveChanges, useUnsavedChanges } from "@/hooks/ui";


function emptySettings(): ArchiveSettings {
  return {
    enabledCategories: [],
    uploadTypes: ["image"],
    uploadChannelId: null,
    legacyStorageChannelId: null,
    moderationChannelId: null,
    moderatorRoleId: null,
  };
}

export function ArchiveSettingsPage({ guildId, csrf, canManageServer, onNavigate, onDirtyChange }: {
  guildId: string;
  csrf: string;
  canManageServer: boolean;
  onNavigate: (page: Page) => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const [options, setOptions] = useState<ArchiveSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [loadStatus, setLoadStatus] = useState<number | null>(null);
  const form = useForm<ArchiveSettings>({
    defaultValues: emptySettings(),
    resolver: zodResolver(archiveSettingsSchema),
    mode: "onChange",
  });
  const draft = form.watch();
  const dirty = form.formState.isDirty;
  const [savedSettings, setSavedSettings] = useState<ArchiveSettings>(emptySettings());
  const replace = useCallback((settings: ArchiveSettings) => {
    setSavedSettings(settings);
    form.reset(settings);
  }, [form.reset]);
  const reset = () => {
    setSaveError("");
    form.reset(savedSettings);
  };

  const persist = useCallback(async (settings: ArchiveSettings) => {
    return api<{ settings: ArchiveSettings }>(
      dashboardRoutes.archiveSettings(guildId),
      csrf,
      { method: "PUT", body: JSON.stringify({ settings }) },
    );
  }, [csrf, guildId]);
  const { saving, error: saveError, setError: setSaveError, save } = useSaveChanges(persist);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const result = await api<ArchiveSettingsResponse>(
        dashboardRoutes.archiveSettings(guildId),
        csrf,
      );
      setOptions(result);
      replace(result.settings);
      setLoaded(true);
      setLoadStatus(null);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Archive settings could not be loaded.");
      setLoadStatus((error as { status?: number })?.status ?? null);
    } finally {
      setLoading(false);
    }
  }, [csrf, guildId, replace]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { onDirtyChange(dirty); }, [dirty, onDirtyChange]);
  useUnsavedChanges(dirty);

  const update = (patch: Partial<ArchiveSettings>) => {
    setSaveError("");
    const options = { shouldDirty: true, shouldValidate: true };
    if (patch.enabledCategories !== undefined) form.setValue("enabledCategories", patch.enabledCategories, options);
    if (patch.uploadTypes !== undefined) form.setValue("uploadTypes", patch.uploadTypes, options);
    if (patch.uploadChannelId !== undefined) form.setValue("uploadChannelId", patch.uploadChannelId, options);
    if (patch.legacyStorageChannelId !== undefined) form.setValue("legacyStorageChannelId", patch.legacyStorageChannelId, options);
    if (patch.moderationChannelId !== undefined) form.setValue("moderationChannelId", patch.moderationChannelId, options);
    if (patch.moderatorRoleId !== undefined) form.setValue("moderatorRoleId", patch.moderatorRoleId, options);
  };

  const toggleValue = (values: string[], value: string, checked: boolean) => (
    checked ? [...values, value] : values.filter(item => item !== value)
  );

  const handleSave = async (values: ArchiveSettings) => {
    if (!dirty || saving) return;
    const validationError = validateArchiveSettings(values, guildId);
    if (validationError) { setSaveError(validationError); return; }
    const result = await save(values);
    if (!result) return;
    replace(result.settings);
    onDirtyChange(false);
  };
  const submit = form.handleSubmit(handleSave);

  if (loading && !loaded) {
    return (
      <section className="page">
        <SectionHeading eyebrow="ARCHIVE CONFIGURATION" title={<>Community <span>Archive.</span></>} subtitle="Loading the selected server's Archive preferences." />
        <Skeleton height={140} />
        <Skeleton height={190} />
        <Skeleton height={150} />
      </section>
    );
  }

  return (
    <section className="page">
      <SectionHeading
        eyebrow="ARCHIVE CONFIGURATION"
        title={<>Community <span>Archive.</span></>}
        subtitle="Choose which archive areas are available and where contributions are received and moderated."
      />
      <ConfigurationNav active="archive" canManageServer={canManageServer} onNavigate={onNavigate} />

      {loadError ? <SectionError message={loadError} status={loadStatus} onRetry={() => { void load(); }} /> : null}
      {options ? <>
        <div className="mb-[15px] grid grid-cols-2 gap-[15px] max-[680px]:grid-cols-1">
          <Card eyebrow="01 / CONTENT" title="Enabled categories">
            <FormSection title="Visible archive areas" description="At least one category must remain enabled.">
              <div
                className="grid grid-cols-2 gap-2 max-[680px]:grid-cols-1"
                role="group"
                aria-label="Enabled Archive categories"
                aria-describedby={draft.enabledCategories.length === 0 ? "archive-category-error" : undefined}
              >
                {options.categories.map(category => (
                  <label className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-[9px] text-[11px] text-[#d2d2d2] cursor-pointer transition-[border-color,background-color] duration-150 has-[:checked]:border-[#525252] has-[:checked]:bg-[#151515] has-[:checked]:text-[var(--accent)] [&>input]:h-[14px] [&>input]:w-[14px] [&>input]:flex-none [&>input]:m-0 [&>input]:accent-[#e4e4e4] [&>input:disabled]:cursor-not-allowed" key={category.value}>
                    <input
                      type="checkbox"
                      checked={draft.enabledCategories.includes(category.value)}
                      onChange={event => update({
                        enabledCategories: toggleValue(draft.enabledCategories, category.value, event.target.checked),
                      })}
                      disabled={!canManageServer || saving}
                    />
                    <span>{category.label}</span>
                  </label>
                ))}
              </div>
              {form.formState.errors.enabledCategories?.message ? <p id="archive-category-error" className="form-field-error" role="alert">{form.formState.errors.enabledCategories.message}</p> : null}
            </FormSection>
          </Card>

          <Card eyebrow="02 / CONTRIBUTIONS" title="Accepted uploads">
            <FormSection title="Upload formats" description="Links remain available independently of these attachment options.">
              <div className="grid grid-cols-2 gap-2 max-[680px]:grid-cols-1">
                {options.upload_types.map(kind => (
                  <label className="flex min-h-11 min-w-0 items-center gap-2.5 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-[9px] text-[11px] text-[#d2d2d2] cursor-pointer transition-[border-color,background-color] duration-150 has-[:checked]:border-[#525252] has-[:checked]:bg-[#151515] has-[:checked]:text-[var(--accent)] [&>input]:h-[14px] [&>input]:w-[14px] [&>input]:flex-none [&>input]:m-0 [&>input]:accent-[#e4e4e4] [&>input:disabled]:cursor-not-allowed" key={kind.value}>
                    <input
                      type="checkbox"
                      checked={draft.uploadTypes.includes(kind.value)}
                      onChange={event => update({
                        uploadTypes: toggleValue(draft.uploadTypes, kind.value, event.target.checked),
                      })}
                      disabled={!canManageServer || saving}
                    />
                    <span>{kind.label}</span>
                  </label>
                ))}
              </div>
            </FormSection>
          </Card>
        </div>

        <Card eyebrow="03 / CHANNEL ROUTING" title="Archive channels">
          <div className="grid grid-cols-2 gap-4 max-[680px]:grid-cols-1">
            <FormField label="Contribution channel" htmlFor="archive-upload-channel" hint="Optional channel for receiving Archive uploads.">
              <select
                id="archive-upload-channel"
                className="min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-2 font-sans text-[12px] text-[#ededed] disabled:cursor-not-allowed disabled:opacity-50"
                value={draft.uploadChannelId ?? ""}
                disabled={!canManageServer || saving}
                onChange={event => update({ uploadChannelId: event.target.value || null })}
              >
                <option value="">Not configured</option>
                {options.channels.map(channel => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
              </select>
            </FormField>
            <FormField label="Legacy storage channel" htmlFor="archive-storage-channel" hint="Keep any existing private storage channel assignment.">
              <select
                id="archive-storage-channel"
                className="min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-2 font-sans text-[12px] text-[#ededed] disabled:cursor-not-allowed disabled:opacity-50"
                value={draft.legacyStorageChannelId ?? ""}
                disabled={!canManageServer || saving}
                onChange={event => update({ legacyStorageChannelId: event.target.value || null })}
              >
                <option value="">Not configured</option>
                {options.channels.map(channel => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
              </select>
            </FormField>
            <FormField label="Moderation channel" htmlFor="archive-moderation-channel" hint="Optional destination for moderation activity.">
              <select
                id="archive-moderation-channel"
                className="min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-2 font-sans text-[12px] text-[#ededed] disabled:cursor-not-allowed disabled:opacity-50"
                value={draft.moderationChannelId ?? ""}
                disabled={!canManageServer || saving}
                onChange={event => update({ moderationChannelId: event.target.value || null })}
              >
                <option value="">Not configured</option>
                {options.channels.map(channel => <option key={channel.id} value={channel.id}>#{channel.name}</option>)}
              </select>
            </FormField>
            <FormField label="Archive moderator role" htmlFor="archive-moderator-role" hint="Optional role allowed to help moderate submissions.">
              <select
                id="archive-moderator-role"
                className="min-h-11 w-full min-w-0 rounded-[var(--radius-control)] border border-[var(--line)] bg-[var(--surface-2)] px-[11px] py-2 font-sans text-[12px] text-[#ededed] disabled:cursor-not-allowed disabled:opacity-50"
                value={draft.moderatorRoleId ?? ""}
                disabled={!canManageServer || saving}
                onChange={event => update({ moderatorRoleId: event.target.value || null })}
              >
                <option value="">Not configured</option>
                {options.roles.map(role => <option key={role.id} value={role.id}>@{role.name}</option>)}
              </select>
            </FormField>
          </div>
          {!canManageServer ? <p className="mt-[15px] border-l-2 border-[#5c5c5c] bg-[#101010] px-[13px] py-[11px] text-[10px] leading-[1.65] text-[#a5a5a5]">Manage Server or Administrator permission is required to edit Archive settings.</p> : null}
        </Card>

        {saveError ? <SectionError message={saveError} onRetry={() => { void submit(); }} /> : null}
        {dirty ? <SaveChangesBar
          label="Unsaved Archive changes"
          detail="Changes apply to this server only."
          ariaLabel="Unsaved Archive configuration"
          saving={saving}
          saveDisabled={!canManageServer || !form.formState.isValid}
          onReset={reset}
          onSave={() => { void submit(); }}
        /> : null}
      </> : null}
    </section>
  );
}
