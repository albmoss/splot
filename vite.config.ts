import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    cloudflare(),
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      includeAssets: ["icon.svg", "apple-touch-icon.png"],
      manifest: {
        name: "Notatki",
        short_name: "Notatki",
        lang: "pl",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#f2f2f7",
        theme_color: "#f2f2f7",
        icons: [
          { src: "/note-ascii-192.png", sizes: "192x192", type: "image/png" },
          { src: "/note-ascii-512.png", sizes: "512x512", type: "image/png" },
          { src: "/note-ascii-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
        shortcuts: [{ name: "Nowa notatka", short_name: "Nowa", url: "/?new=1", icons: [{ src: "/note-ascii-192.png", sizes: "192x192" }] }],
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
});
