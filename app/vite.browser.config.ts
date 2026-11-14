import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import product from "../product.json" with { type: "json" };
import { resolve } from "node:path";
import { injectMetadata } from "../scripts/seo.mjs";
import { generateLanguagePages, publicHome } from "../scripts/i18n-pages.mjs";

// The legacy hostname remains usable for browser-local project recovery. Publish
// its own canonical until the new DNS/TLS/host rules have actually been verified.
const origin = process.env.DRAWPLOTIA_SEO_ORIGIN ?? product.siteOrigin;
if (![product.siteOrigin, product.legacySiteOrigin].includes(origin))
  throw new Error("SEO origin must be one of the configured application hosts.");
let outputDirectory: string;

export default defineConfig({
  base: "/",
  publicDir: "public-browser",
  plugins: [react(), {
    name: "product-seo",
    configResolved(config) { outputDirectory = resolve(config.root, config.build.outDir); },
    async transformIndexHtml(html) { return injectMetadata(html.replace('<div id="root"></div>', `<div id="root">${await publicHome('en')}</div>`), "en", { origin }); },
    async closeBundle() {
      await generateLanguagePages(outputDirectory, origin);
    },
  }],
  build: {
    target: "es2022", sourcemap: false, assetsInlineLimit: 0,
    rollupOptions: { output: { manualChunks(id) {
      const file = id.replaceAll('\\', '/');
      if (file.endsWith('/runtime-approved.json')) return 'catalog-approval';
      if (file.endsWith('/runtime-gallery.json')) return 'catalog-data';
      if (file.endsWith('/runtime-previews.json')) return 'catalog-previews';
      if (file.endsWith('/library-classification.json')) return 'catalog-classification';
    } } },
  },
  server: { host: "127.0.0.1", strictPort: true },
});
