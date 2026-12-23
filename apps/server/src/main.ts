import { serve } from "@hono/node-server";
import { mountStatic } from "./static.js";
import { openStore } from "@gh-stars/core";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { getDataPaths } from "./paths.js";
import { createGitHubReader } from "./github.js";
import { refreshReadmes, synchronize } from "./sync.js";
import { createGitHubManagement } from "./management-github.js";

import { claimRuntime, readRuntime }  from './runtime.js';

const DEFAULT_PORT = 4318;
const port = Number(process.env.GH_STARS_PORT ?? DEFAULT_PORT);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error("GH_STARS_PORT must be an integer between 1024 and 65535.");
const paths = getDataPaths();
const existing = readRuntime(paths.directory);
if (existing && process.env.GH_STARS_HEADLESS !== '1') {
  try {
    const response = await fetch(`${existing.origin}/api/runtime`, { headers: { 'X-Workbench-Runtime': existing.instanceId }, signal: AbortSignal.timeout(1000) });
    if (response.ok) { console.log(`Star 工作台: ${existing.origin}`); process.exit(0); }
  } catch { /* A stale backend is reclaimed by claimRuntime. */ }
}
const runtime = claimRuntime(paths.directory);
const store = openStore(paths.database);
const runtimePort = process.env.GH_STARS_HEADLESS === '1' && !process.env.GH_STARS_PORT ? 0 : port;
let origin = `http://127.0.0.1:${port}`;
const appOptions = {
  runtimeId: runtime.instanceId,
  stopRuntime: () => shutdown(),
  store,
  get origin() { return origin; },
  materials: paths.materials,
  synchronize: () => synchronize(store, createGitHubReader(), paths.materials),
  refreshMaterials: (repositoryIds: string[] | undefined) => Promise.resolve(refreshReadmes(store, createGitHubReader(), paths.materials, repositoryIds)),
  management: createGitHubManagement(),
};
let app = createApp(appOptions);
const staticRoot = fileURLToPath(new URL("../../web/dist", import.meta.url));
mountStatic(app, staticRoot);
const server = serve({ fetch: (request, env) => app.fetch(request, env), port: runtimePort, hostname: "127.0.0.1" }, (info) => {
    origin = `http://127.0.0.1:${info.port}`;
    app = createApp(appOptions);
    mountStatic(app, staticRoot);
    runtime.publish(origin);
    console.log(`Star 工作台: ${origin}`);
  },
);
server.on("error", () => {
  runtime.release();
  store.close();
  process.exitCode = 1;
});
const shutdown = () => {
  server.close(() => {
    runtime.release();
    store.close();
    process.exit(0);
  });
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
