export function formText(form: FormData, name: string): string {
  const value = form.get(name);
  if (typeof value !== "string") return "";
  // Spaces can be part of a password. Everywhere else they are paste accidents.
  return name === "password" ? value : value.trim();
}

/** Where to go after signing in. Only paths on this site, or a link could send people elsewhere. */
export function localPath(next: string | undefined): string {
  if (!next?.startsWith("/")) return "/";
  try {
    const url = new URL(next, "http://local.invalid");
    return url.host === "local.invalid" ? url.pathname + url.search + url.hash : "/";
  } catch {
    return "/";
  }
}

const YOUTUBE_HOSTS = /^(www\.|m\.|music\.)?(youtube\.com|youtube-nocookie\.com|youtu\.be)$/;

/** A quick check while typing. The server does the real one. */
export function looksLikeYouTube(text: string): boolean {
  const trimmed = text.trim();
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    return YOUTUBE_HOSTS.test(url.hostname) && (url.pathname.length > 1 || url.search.length > 1);
  } catch {
    return false;
  }
}
