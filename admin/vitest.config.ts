import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  esbuild: { jsx: "automatic" },
  test: {
    environment: "node",
    coverage: {
      provider: "v8",
      reporter: ["text", "json-summary"],
      include: ["src/lib/api.ts", "src/lib/review.ts", "src/lib/staff-queue.ts", "src/components/session/session-storage.ts",
        "src/components/session/SessionProvider.tsx", "src/components/session/RequireAdminSession.tsx",
        "src/components/ui/VisibleRows.tsx"]
    }
  }
});
