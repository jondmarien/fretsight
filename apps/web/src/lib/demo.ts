/**
 * The demo is this same app without a server: `bun run build:demo`. It has one song, no accounts and no
 * uploads, and forgets everything when the page is closed.
 *
 * Where something from `src/demo` is loaded, write `import.meta.env.MODE === "demo"` out in full. The
 * build only leaves an `import()` away when the constant stands right next to it.
 */
export const DEMO = import.meta.env.MODE === "demo";

export const REPOSITORY = "https://github.com/jondmarien/Plucksight";
