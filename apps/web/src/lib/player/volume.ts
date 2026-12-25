const STORAGE_KEY = "fretsight-volume";
/** The last one that could be heard, to go back to after a mute. */
const AUDIBLE_KEY = "fretsight-volume-audible";

const read = (key: string): number => {
  try {
    const saved = Number(localStorage.getItem(key) ?? 1);
    return saved >= 0 && saved <= 1 ? saved : 1;
  } catch {
    return 1;
  }
};

export const savedVolume = (): number => read(STORAGE_KEY);
export const savedAudibleVolume = (): number => read(AUDIBLE_KEY) || 1;

export function saveVolume(volume: number): void {
  try {
    localStorage.setItem(STORAGE_KEY, String(volume));
    if (volume > 0) localStorage.setItem(AUDIBLE_KEY, String(volume));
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
