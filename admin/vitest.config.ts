import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/lib/api.ts", "src/lib/review.ts", "src/lib/staff-queue.ts", "src/components/session/session-storage.ts"]
    }
  }
});
