import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

function demoPwaStub(): Plugin {
  const virtualId = "virtual:pwa-register";
  const resolvedId = "\0demo-pwa-stub";
  return {
    name: "demo-pwa-stub",
    resolveId(id) {
      return id === virtualId ? resolvedId : null;
    },
    load(id) {
      return id === resolvedId ? "export function registerSW() { return async () => {}; }" : null;
    },
  };
}

function prodDemoStub(): Plugin {
  const virtualId = "\0prod-demo-stub";
  return {
    name: "prod-demo-stub",
    enforce: "pre",
    resolveId(id, importer) {
      if (importer && (id.endsWith("demoAssets.ts") || id.endsWith("demoAssets"))) return virtualId;
      return null;
    },
    load(id) {
      return id === virtualId ? "export const DEMO_IMAGE_URLS = {};" : null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === "demo" || process.env.VITE_DEMO === "1";
  if (demo) {
    return {
      base: "./",
      define: { "import.meta.env.VITE_DEMO": JSON.stringify("1") },
      build: { outDir: "dist-demo" },
      plugins: [react(), demoPwaStub()],
    };
  }
  return {
    define: { "import.meta.env.VITE_DEMO": JSON.stringify("0") },
    plugins: [
      prodDemoStub(),
      react(),
      cloudflare(),
      VitePWA({
        registerType: "prompt",
        injectRegister: false,
        includeAssets: ["icon.svg", "apple-touch-icon.png"],
        manifest: {
          name: "Splot",
          short_name: "Splot",
          lang: "pl",
          start_url: "/",
          scope: "/",
          display: "standalone",
          background_color: "#f2f2f7",
          theme_color: "#f2f2f7",
          icons: [
            { src: "/notatki-192.png", sizes: "192x192", type: "image/png" },
            { src: "/notatki-512.png", sizes: "512x512", type: "image/png" },
            { src: "/notatki-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
          shortcuts: [{ name: "Nowa notatka", short_name: "Nowa", url: "/?new=1", icons: [{ src: "/notatki-192.png", sizes: "192x192" }] }],
        },
        workbox: {
          navigateFallback: "/index.html",
          navigateFallbackDenylist: [/^\/api\//],
          globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
          runtimeCaching: [
            {
              urlPattern: ({ url, request }) => url.pathname.startsWith("/api/files/") && request.method === "GET",
              handler: "CacheFirst",
              options: { cacheName: "files", expiration: { maxEntries: 400 }, cacheableResponse: { statuses: [200] } },
            },
          ],
        },
      }),
    ],
  };
});
