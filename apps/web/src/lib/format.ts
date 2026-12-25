export function formatTime(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(total / 60);
  return `${minutes}:${String(total % 60).padStart(2, "0")}`;
}

/** `42 minutes`, `1 h 5 min`. */
export function formatPractice(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "less than a minute";
  if (minutes < 60) return minutes === 1 ? "1 minute" : `${minutes} minutes`;
  return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  const mb = bytes / (1024 * 1024);
  if (mb >= 1000) return `${(mb / 1024).toFixed(1)} GB`;
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export function formatSigned(value: number): string {
  if (value === 0) return "0";
  return value > 0 ? `+${value}` : `\u2212${Math.abs(value)}`;
}

/** A file name that is legal on Windows, macOS and Linux. */
export function safeFileName(title: string): string {
  const cleaned = title
    // oxlint-disable-next-line no-control-regex -- control characters are exactly what must go
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[. ]+$/, "");
  if (!cleaned) return "song";
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(cleaned) ? `${cleaned} song` : cleaned;
}

/** Title and channel names arrive with an extension or underscores from file pickers. */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, "").replace(/[_]+/g, " ");
  return base.replace(/\s+/g, " ").trim().slice(0, 200) || "Untitled song";
}

/** How long this server keeps recordings. */
export function keptFor(hours: number | undefined): string {
  if (hours === undefined) return "a limited time";
  if (hours < 36) return hours === 24 ? "one day" : hours === 1 ? "one hour" : `${hours} hours`;
  return `${Math.round(hours / 24)} days`;
}
