const STORAGE_KEY = "fretsight-volume";

export function savedVolume(): number {
  try {
    const saved = Number(localStorage.getItem(STORAGE_KEY) ?? 1);
    return saved >= 0 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
}

export function saveVolume(volume: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(volume));
  } catch {
    // Without storage the volume is only kept until the page closes.
  }
}

/** iPhones and iPads only let the buttons on the side change the volume of a recording. */
export function canSetVolume(): boolean {
  const probe = new Audio();
  probe.volume = 0.5;
  return probe.volume === 0.5;
}
