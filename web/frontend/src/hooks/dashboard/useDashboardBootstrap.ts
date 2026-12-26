"use client";

import { useEffect, type Dispatch, type MutableRefObject, type SetStateAction } from "react";
import { api, errorMessage } from "../../lib/api";
import { getRememberedGuild } from "../../lib/cookies";
import { baseUrl } from "../../lib/base-url";
import type { Bootstrap, CookiePreferences, DashboardConsent, Guild, User } from "../../types/dashboard";

type Setter<T> = Dispatch<SetStateAction<T>>;

interface DashboardBootstrapOptions {
  routeReady: boolean;
  routeUserId: string;
  routeGuildId: string;
  pushToast: (message: string, error?: boolean) => void;
  cookiePreferenceRevision: MutableRefObject<number>;
  preferencesAllowedRef: MutableRefObject<boolean | null>;
  activeGuildIdRef: MutableRefObject<string>;
  setUser: Setter<User | null>;
  setGuilds: Setter<Guild[]>;
  setCsrf: Setter<string>;
  setBotModerator: Setter<boolean>;
  setConsent: Setter<DashboardConsent | null>;
  setConsentError: Setter<string>;
  setPreferencesAllowed: Setter<boolean | null>;
  setCookiePreferencesSaved: Setter<boolean>;
  setServerPickerOpen: Setter<boolean>;
  setGuildId: Setter<string>;
  setServerSetupComplete: Setter<boolean>;
  setInitialLoading: Setter<boolean>;
  setBootstrapError: Setter<string>;
}

export function useDashboardBootstrap({
  routeReady, routeUserId, routeGuildId, pushToast, cookiePreferenceRevision,
  preferencesAllowedRef, activeGuildIdRef, setUser, setGuilds, setCsrf, setBotModerator,
  setConsent, setConsentError, setPreferencesAllowed, setCookiePreferencesSaved,
  setServerPickerOpen, setGuildId, setServerSetupComplete, setInitialLoading, setBootstrapError,
}: DashboardBootstrapOptions) {
  useEffect(() => {
    if (!routeReady) return;
    let active = true;
    api<Bootstrap>("/api/bootstrap").then(async data => {
      if (!active) return;
      setUser(data.user);
      const availableGuilds = data.guilds || [];
      setGuilds(availableGuilds);
      setCsrf(data.csrf_token || "");
      setBotModerator(data.bot_moderator === true);
      let consentStatus: DashboardConsent;
      try {
        consentStatus = await api<DashboardConsent>("/api/consent");
      } catch (error) {
        if (active) {
          setConsentError(errorMessage(error));
          pushToast(errorMessage(error), true);
        }
        return;
      }
      if (!active) return;
      setConsent(consentStatus);
      setConsentError("");
      let rememberServer = false;
      let preferenceSaved = false;
      const preferenceRevision = cookiePreferenceRevision.current;
      try {
        const cookiePreferences = await api<CookiePreferences>("/api/cookies");
        preferenceSaved = cookiePreferences.saved === true;
        rememberServer = preferenceSaved && cookiePreferences.remember_server === true;
        if (cookiePreferenceRevision.current !== preferenceRevision) {
          rememberServer = preferencesAllowedRef.current === true;
          preferenceSaved = true;
        } else {
          preferencesAllowedRef.current = rememberServer;
          if (active) setPreferencesAllowed(rememberServer);
        }
      } catch {
        if (cookiePreferenceRevision.current !== preferenceRevision) {
          rememberServer = preferencesAllowedRef.current === true;
          preferenceSaved = true;
        } else {
          preferencesAllowedRef.current = false;
          if (active) setPreferencesAllowed(false);
        }
      }
      if (!active) return;
      setCookiePreferencesSaved(preferenceSaved);
      let rememberedGuild = "";
      if (rememberServer) rememberedGuild = getRememberedGuild() || "";
      const canSelect = (candidate: unknown) => candidate != null && availableGuilds.some(
        guild => String(guild.id) === String(candidate) && guild.bot_installed,
      );
      if (routeUserId && data.user.id !== routeUserId) {
        window.location.assign(baseUrl("/dashboard"));
        return;
      }
      const deepLinkedGuild = routeGuildId && routeUserId === data.user.id
        ? availableGuilds.find(guild => String(guild.id) === routeGuildId && guild.bot_installed)
        : undefined;
      if (routeGuildId && routeUserId && !deepLinkedGuild) {
        window.location.assign(baseUrl("/dashboard"));
        return;
      }
      const selected = String([
        deepLinkedGuild?.id, rememberedGuild, data.selected_guild_id,
        availableGuilds.find(guild => guild.bot_installed)?.id,
      ].find(canSelect) || "");
      if (availableGuilds.length && !routeGuildId) setServerPickerOpen(true);
      activeGuildIdRef.current = selected;
      setGuildId(selected);
      setServerSetupComplete(false);
      if (!selected && availableGuilds.length) {
        pushToast("No installed server is available where you have dashboard access.");
      } else if (!selected && data.bot_moderator !== true) {
        pushToast("No server is available where you have Manage Server or Administrator permission.", true);
      }
    }).catch(error => {
      if (active) {
        setBootstrapError(errorMessage(error));
        pushToast(errorMessage(error), true);
      }
    }).finally(() => {
      if (active) setInitialLoading(false);
    });
    return () => { active = false; };
  }, [routeReady, pushToast, routeUserId, routeGuildId]);
}
