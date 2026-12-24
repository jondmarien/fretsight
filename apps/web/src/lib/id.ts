/**
 * An id for a note made here. `crypto.randomUUID` is missing on plain http, and self-hosted servers
 * on a home network often have no https.
 */
export function newNoteId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `u-${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}
