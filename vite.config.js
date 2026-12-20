import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The app is one React file (src/dagdagpuhunan-system.jsx). On Vercel the API is
// served from the same domain under /api, so no cross-site setup is needed.
// For local work, `npm run dev:api` starts the API on :4000 and Vite forwards /api.
export default defineConfig({
  plugins: [react()],
  build: { outDir: "dist", target: "es2020", sourcemap: false, chunkSizeWarningLimit: 4000 },
  server: { proxy: { "/api": "http://localhost:4000" } },
});
