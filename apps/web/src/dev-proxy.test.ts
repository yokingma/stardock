import { createServer as createHttpServer, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text as readText } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createServer, type ViteDevServer } from "vite";
import { openStore } from "@gh-stars/core";
import { createApp } from "../../server/src/app.js";

const HOST = "127.0.0.1";
const DIRECTORY = mkdtempSync(join(tmpdir(), "gh-stars-dev-proxy-"));
const store = openStore(join(DIRECTORY, "stars.sqlite"));
const backend = createHttpServer();
let frontend: ViteDevServer | undefined;
let origin: string;

function serverOrigin(server: Pick<Server, "address">): string {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("HTTP server did not bind a TCP port.");
  return `http://${HOST}:${address.port}`;
}

beforeAll(async () => {
  await new Promise<void>((resolve) => backend.listen(0, HOST, resolve));
  const backendOrigin = serverOrigin(backend);
  const app = createApp({ store, origin: backendOrigin, materials: join(DIRECTORY, "public"), synchronize: async () => undefined });
  backend.on("request", (incoming, outgoing) => {
    const respond = async () => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) {
        if (value !== undefined) headers.set(name, value.toString());
      }
      const body = ["GET", "HEAD"].includes(incoming.method ?? "GET") ? undefined : await readText(incoming);
      const response = await app.request(`${backendOrigin}${incoming.url}`, { method: incoming.method, headers, body });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(await response.text());
    };
    void respond().catch(() => { outgoing.writeHead(500); outgoing.end(); });
  });
  vi.stubEnv("GH_STARS_PORT", new URL(backendOrigin).port);
  frontend = await createServer({
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: fileURLToPath(new URL("../vite.config.ts", import.meta.url)),
    cacheDir: join(DIRECTORY, "vite-cache"),
    server: { host: HOST, port: 0 },
    logLevel: "silent",
  });
  await frontend.listen();
  if (!frontend.httpServer) throw new Error("Vite HTTP server was not started.");
  origin = serverOrigin(frontend.httpServer);
});

afterAll(async () => {
  await frontend?.close();
  await new Promise<void>((resolve, reject) => backend.close((error) => error ? reject(error) : resolve()));
  store.close();
  rmSync(DIRECTORY, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

it("serves hot reload and proxies local API writes while retaining origin and session guards", async () => {
  const client = await fetch(`${origin}/@vite/client`);
  expect(client.status).toBe(200);
  expect(await client.text()).toContain("WebSocket");
  const refresh = await fetch(`${origin}/@react-refresh`);
  expect(await refresh.text()).toContain("injectIntoGlobalHook");
  const response = await fetch(`${origin}/api/bootstrap`);
  expect(response.headers.get("content-type")).toContain("application/json");
  const bootstrap: { session: string } = await response.json();
  const write = (source: string, session: string, site = "same-origin") => fetch(`${origin}/api/sync`, {
    method: "POST",
    headers: { Origin: source, "X-Workbench-Session": session, "Sec-Fetch-Site": site },
  });
  expect((await write(origin, bootstrap.session)).status).toBe(202);
  expect((await write("https://evil.example", bootstrap.session)).status).toBe(403);
  expect((await write(origin, "invalid-session")).status).toBe(403);
  expect((await write(origin, bootstrap.session, "cross-site")).status).toBe(403);
});
