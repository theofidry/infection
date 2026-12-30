import { resolve } from "node:path";
import devServer from "@hono/vite-dev-server";
import { defineConfig } from "vitest/config";

export default defineConfig({
    root: "src/client",
    test: { root: import.meta.dirname },
    plugins: [devServer({ entry: resolve(import.meta.dirname, "src/server.ts"), exclude: [/^(?!\/api\/)/] })],
    server: { port: Number(process.env.PORT ?? 8000), strictPort: true },
    appType: "mpa",
    publicDir: false,
});
