import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { resolveApiOrigin, usableRuntimeOrigin } from "./src/api-origin.js";

const LOOPBACK_HOST = "127.0.0.1";
const DEV_PORT = 5173;
function getApiOrigin(): string {
  const directory = process.env.GH_STARS_DATA_DIR
    ? resolve(process.env.GH_STARS_DATA_DIR)
    : fileURLToPath(new URL("../../.data", import.meta.url));
  const databasePath = join(directory, "stars.sqlite");
  if (!existsSync(databasePath)) return resolveApiOrigin(process.env.GH_STARS_PORT, null);
  try {
    const requireFromCore = createRequire(new URL("../../packages/core/package.json", import.meta.url));
    const Database = requireFromCore("better-sqlite3") as new (
      path: string,
      options: { readonly: boolean },
    ) => {
      prepare: (sql: string) => { get: () => { value: string } | undefined };
      close: () => void;
    };
    const database = new Database(databasePath, { readonly: true });
    let setting: { value: string } | undefined;
    try {
      setting = database
        .prepare("SELECT value FROM settings WHERE key = 'backend-runtime'")
        .get();
    } finally {
      database.close();
    }
    const owner: unknown = setting ? JSON.parse(setting.value) : null;
    const runtimeOrigin = usableRuntimeOrigin(owner, (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    });
    return resolveApiOrigin(process.env.GH_STARS_PORT, runtimeOrigin);
  } catch {
    return resolveApiOrigin(process.env.GH_STARS_PORT, null);
  }
}

const apiOrigin = getApiOrigin();

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: LOOPBACK_HOST,
    port: DEV_PORT,
    strictPort: true,
    proxy: {
      "/api": {
        target: apiOrigin,
        changeOrigin: true,
        configure: (proxy) => {
          proxy.on("proxyReq", (outgoing, incoming) => {
            // Translate only same-origin development writes; foreign origins must still fail backend guards.
            if (incoming.headers.origin === `http://${incoming.headers.host}`) {
              outgoing.setHeader("Origin", apiOrigin);
            }
          });
        },
      },
    },
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
});
