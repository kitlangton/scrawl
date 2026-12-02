import { defineConfig } from "vitest/config"

// Bun runs vitest here (`bun --bun vitest run`), and Bun has no forks pool: tests run in worker threads.
export default defineConfig({
  test: { pool: "threads", include: ["src/**/*.test.ts"], testTimeout: 60_000 },
})
