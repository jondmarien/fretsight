/** A switch that stays the way someone left it, in this browser. */
export function savedFlag(key: string): boolean {
  try {
    return localStorage.getItem(key) === "on";
  } catch {
    return false;
  }
}

export function saveFlag(key: string, on: boolean): void {
  try {
    localStorage.setItem(key, on ? "on" : "off");
  } catch {
    // Without storage it is only kept until the page closes.
  }
}
