import Cookies from "js-cookie";
import { isDiscordSnowflake } from "@/lib/validation";

const REMEMBERED_GUILD_COOKIE = "lemegeton_selected_guild";
const LEGACY_REMEMBERED_GUILD_KEY = "lemegeton:selected-guild";
const COOKIE_LIFETIME_DAYS = 180;

function isSecureContext(): boolean {
  return typeof window !== "undefined" && window.location.protocol === "https:";
}

function cookieAttributes() {
  return {
    expires: COOKIE_LIFETIME_DAYS,
    path: "/",
    sameSite: "lax" as const,
    secure: isSecureContext(),
  };
}

function removeLegacyPreference(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LEGACY_REMEMBERED_GUILD_KEY);
  } catch {}
}

export function clearRememberedGuild(): void {
  if (typeof document !== "undefined") {
    Cookies.remove(REMEMBERED_GUILD_COOKIE, {
      path: "/",
      sameSite: "lax",
      secure: isSecureContext(),
    });
  }
  removeLegacyPreference();
}

export function setRememberedGuild(guildId: string): void {
  if (typeof document === "undefined") return;
  if (!isDiscordSnowflake(guildId)) {
    clearRememberedGuild();
    return;
  }

  Cookies.set(REMEMBERED_GUILD_COOKIE, guildId, cookieAttributes());
  removeLegacyPreference();
}

export function getRememberedGuild(): string | null {
  if (typeof document === "undefined") return null;

  const stored = Cookies.get(REMEMBERED_GUILD_COOKIE);
  if (isDiscordSnowflake(stored)) return stored;
  if (stored !== undefined) {
    Cookies.remove(REMEMBERED_GUILD_COOKIE, {
      path: "/",
      sameSite: "lax",
      secure: isSecureContext(),
    });
  }

  if (typeof window === "undefined") return null;

  let legacy: string | null;
  try {
    legacy = window.localStorage.getItem(LEGACY_REMEMBERED_GUILD_KEY);
    if (legacy !== null) window.localStorage.removeItem(LEGACY_REMEMBERED_GUILD_KEY);
  } catch {
    return null;
  }

  if (!isDiscordSnowflake(legacy)) return null;
  Cookies.set(REMEMBERED_GUILD_COOKIE, legacy, cookieAttributes());
  return legacy;
}
