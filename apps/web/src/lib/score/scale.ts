export const SCALE_STEP = 0.15;
const SMALLEST = 0.7;
const LARGEST = 1.9;
const STORAGE_KEY = "fretsight-tab-size";

export const clampScale = (scale: number): number =>
  Math.min(LARGEST, Math.max(SMALLEST, Math.round(scale * 100) / 100));

export function savedScale(): number {
  const fallback = window.innerWidth < 640 ? 0.85 : 1.15;
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY));
    return saved > 0 ? clampScale(saved) : fallback;
  } catch {
    return fallback;
  }
}

export function saveScale(scale: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(scale));
  } catch {
    // Without storage the size is only kept until the page closes.
  }
}
