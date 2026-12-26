import { defineConfig } from "@playwright/test";
import base from "./playwright.config.ts";

const PORT = "8798";
const url = `http://localhost:${PORT}`;

/** The demo without a server, built with `bun run build:demo`. */
export default defineConfig({
  ...base,
  testDir: "demo",
  use: { ...base.use, baseURL: url },
  webServer: {
    command: "bun demo/serve.ts",
    url,
    env: { DEMO_PORT: PORT },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
