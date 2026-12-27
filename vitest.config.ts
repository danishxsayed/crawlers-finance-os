import { defineConfig } from "vitest/config";
import path from "node:path";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // Component tests (*.test.tsx) pick jsdom with a `@vitest-environment jsdom` comment.
    setupFiles: ["src/test/setup.ts"],
    environment: "node",
    // Database tests share one test database, so run files one at a time.
    fileParallelism: false,
  },
  resolve: { alias: { "@": path.resolve(__dirname, "src"), "server-only": path.resolve(__dirname, "src/test/empty.ts") } },
});
