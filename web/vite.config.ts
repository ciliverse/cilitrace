import { fileURLToPath } from "node:url";
import { atlas } from "./atlas.ts";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => {
  // Select exactly one transport at build time. A demo must never proxy or bundle the probe API.
  const demo = mode === "demo";
  const api = demo ? "./src/demo/api.ts" : "./src/api.ts";
  return {
    plugins: [
      atlas(),
      react(),
      demo && {
        name: "cilitrace-demo",
        generateBundle() {
          const live = fileURLToPath(new URL("./src/api.ts", import.meta.url));
          if (this.getModuleInfo(live)) this.error("Demo cannot include the live probe API.");
        },
        transformIndexHtml(html) {
          return html
            .replace("<title>CiliTrace</title>", "<title>CiliTrace Demo · Simulated routes</title>")
            .replace(
              "CiliTrace · IPv4 traceroute, hop latency and route maps",
              "Explore simulated routes, hop latency and protocol comparisons in your browser. No network probes are sent.",
            );
        },
      },
    ],
    resolve: { alias: { "@trace-api": fileURLToPath(new URL(api, import.meta.url)) } },
    build: { outDir: demo ? "dist-demo" : "dist" },
    server: demo ? {} : { proxy: { "/api": "http://127.0.0.1:8787" } },
  };
});
