import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The app is one React file (src/dagdagpuhunan-system.jsx). On Vercel the API is
// served from the same domain under /api, so no cross-site setup is needed.
// For local work, `npm run dev:api` starts the API on :4000 and Vite forwards /api.
export default defineConfig(({ mode }) => {
  // __LIVE_BUILD__ is true when VITE_API_BASE is set, i.e. the app will talk to a real
  // server. The demo accounts, their passwords and their password digests sit behind it in
  // the source, so a live build does not contain them at all (the bundler drops the dead
  // branch). A demo build (VITE_API_BASE empty) keeps them: that mode has no server.
  const env = { ...loadEnv(mode, process.cwd(), "VITE_"), ...process.env };
  const live = String(env.VITE_API_BASE || "").trim() !== "";
  return {
    plugins: [react()],
    define: { __LIVE_BUILD__: JSON.stringify(live) },
    build: { outDir: "dist", target: "es2020", sourcemap: false, chunkSizeWarningLimit: 4000 },
    server: { proxy: { "/api": "http://localhost:4000" } },
  };
});
