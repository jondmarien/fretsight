import { alphaTab } from "@coderline/alphatab-vite";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiUrl = process.env.API_URL ?? "http://localhost:3000";

export default defineConfig({
  // The router plugin has to run before the React plugin.
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      quoteStyle: "double",
      semicolons: true,
    }),
    react(),
    tailwindcss(),
    alphaTab(),
  ],
  // The API expects exactly this address in development, see scripts/start.ts.
  server: {
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: apiUrl, changeOrigin: false } },
  },
});
