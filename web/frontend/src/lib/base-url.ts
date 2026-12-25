const configuredBaseUrl = process.env.NEXT_PUBLIC_BASE_URL?.trim() ?? "";

export const BASE_URL = configuredBaseUrl.replace(/\/+$/, "");

export function baseUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith("/") ? path : "/" + path;
  return BASE_URL ? BASE_URL + normalizedPath : normalizedPath;
}
