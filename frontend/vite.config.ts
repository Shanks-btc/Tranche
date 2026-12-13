import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@blueprint": new URL("./src/blueprint", import.meta.url).pathname,
    },
  },
  define: {
    "process.env": {},
    global: "globalThis",
  },
});
