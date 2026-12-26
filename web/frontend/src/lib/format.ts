export function number(value: number | null | undefined): string {
  return value == null || !Number.isFinite(Number(value)) ? "—" : Number(value).toLocaleString();
}

export function timeAgo(value?: string): string {
  if (!value) return "Unknown time";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const elapsed = Math.max(0, Math.floor((Date.now() - parsed.getTime()) / 1000));
  if (elapsed < 60) return "Just now";
  if (elapsed < 3600) return Math.floor(elapsed / 60) + "m ago";
  if (elapsed < 86400) return Math.floor(elapsed / 3600) + "h ago";
  return Math.floor(elapsed / 86400) + "d ago";
}
