import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import packageInfo from "./package.json";

export default defineConfig({
  plugins: [vue()],
  define: {
    __APP_VERSION__: JSON.stringify(packageInfo.version),
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
  server: {
    host: "0.0.0.0",
    port: 5188,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5190",
        changeOrigin: true,
      },
    },
  },
});
