import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  test: {
    exclude: ["e2e/**", "**/node_modules/**", "**/dist/**"]
  },
  resolve: {
    alias: {
      "@": root
    }
  }
});
