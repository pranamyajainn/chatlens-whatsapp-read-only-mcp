import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // Test-only values. The dev stub login is also limited to localhost in code.
      miniflare: { bindings: { ENV: "dev", SESSION_SECRET: "test-session-secret-0123456789abcdef", RELAY_TIMEOUT_MS: "800", RATE_LIMIT_PER_MIN: "30" } },
    }),
  ],
  test: { include: ["test/**/*.test.ts"] },
});
