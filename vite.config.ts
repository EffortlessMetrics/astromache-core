import { defineConfig } from "vite-plus";
export default defineConfig({
  fmt: {
    astro: true,
    overrides: [
      // These projects are exported as independent historical consumer fixtures.
      { files: ["recipes/**/*.astro", "starters/**/*.astro"], options: { astro: false } },
    ],
  },
  test: { include: ["packages/**/*.test.ts"] },
});
