import { BASE_URL } from "@/lib/base-url";

const configuredApiUrl = process.env.NEXT_PUBLIC_API_URL?.trim() ?? "";

export const API_URL = (configuredApiUrl || BASE_URL).replace(/\/+$/, "");

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : "/" + path;
  return API_URL ? API_URL + normalizedPath : normalizedPath;
}
