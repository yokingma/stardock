import { serveStatic } from "@hono/node-server/serve-static";
import type { Hono } from "hono";
import { relative } from "node:path";
export function mountStatic(app: Hono, directory: string): void {
  const root = relative(process.cwd(), directory);
  app.use("/assets/*", serveStatic({ root }));
  app.use("/brand/*", serveStatic({ root }));
  app.get("/", serveStatic({ root, path: "index.html" }));
}
