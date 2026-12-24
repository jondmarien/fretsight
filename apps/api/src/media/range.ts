export type ByteRange =
  { type: "full" } | { type: "partial"; start: number; end: number } | { type: "unsatisfiable" };

const FULL: ByteRange = { type: "full" };
const UNSATISFIABLE: ByteRange = { type: "unsatisfiable" };

/**
 * Resolves a `Range` header against a file size; `end` is inclusive. As RFC 9110 allows, anything that is
 * not one well-formed byte range is ignored and gets the whole file. That includes multiple ranges,
 * which media players do not send and attackers use to multiply the work.
 */
export function resolveRange(header: string | undefined, size: number): ByteRange {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header?.trim() ?? "");
  const first = match?.[1] ?? "";
  const last = match?.[2] ?? "";
  if (first === "" && last === "") return FULL;

  if (first === "") {
    const suffix = Number(last);
    if (suffix === 0 || size === 0) return UNSATISFIABLE;
    return { type: "partial", start: Math.max(0, size - suffix), end: size - 1 };
  }
  const start = Number(first);
  if (last !== "" && Number(last) < start) return FULL;
  if (start >= size) return UNSATISFIABLE;
  const end = last === "" ? size - 1 : Math.min(Number(last), size - 1);
  return { type: "partial", start, end };
}
