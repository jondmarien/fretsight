import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";
import { BASE_URL, serverEnv } from "./environment.ts";

// Cloud sandboxes ship a browser at a fixed path. Everywhere else Playwright finds its own.
const preinstalled = "/opt/pw-browsers/chromium";
const executablePath = process.env.CI || !existsSync(preinstalled) ? undefined : preinstalled;

export default defineConfig({
  testDir: "tests",
  timeout: 45_000,
  expect: { timeout: 15_000 },
  // The fixture worker handles one song at a time.
  workers: 2,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: [
        "--autoplay-policy=no-user-gesture-required",
        "--use-fake-device-for-media-stream",
        "--use-fake-ui-for-media-stream",
      ],
    },
  },
  webServer: {
    command: "bun ../scripts/start.ts",
    url: `${BASE_URL}/healthz`,
    env: serverEnv,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "pipe",
  },
});
