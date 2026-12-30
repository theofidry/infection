import devServer from "@hono/vite-dev-server";
import { defineConfig } from "vite";

export default defineConfig({
    plugins: [devServer({ entry: "src/server.ts", exclude: [/^(?!\/api\/)/] })],
    server: { port: Number(process.env.PORT ?? 8000), strictPort: true },
    appType: "mpa",
    publicDir: false,
});
